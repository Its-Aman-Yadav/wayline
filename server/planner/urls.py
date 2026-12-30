import logging
from datetime import timedelta, timezone
from django.conf import settings
from django.http import FileResponse, JsonResponse
from django.urls import path
from django.utils.timezone import now
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from . import providers
from .engine import NoData, miles

logger = logging.getLogger(__name__)


class Location(serializers.ListField):
    child = serializers.FloatField(min_value=-180, max_value=180)

    def __init__(self, **kwargs):
        super().__init__(min_length=2, max_length=2, **kwargs)

    def to_internal_value(self, data):
        coords = super().to_internal_value(data)
        if len(coords) != 2:
            raise serializers.ValidationError("Use [longitude, latitude].")
        x, y = coords
        if not (-85 < y < 85 and -180 <= x <= 180):
            raise serializers.ValidationError("Invalid map coordinate.")
        return [round(x, 6), round(y, 6)]


class Trip(serializers.Serializer):
    origin = Location()
    destination = Location()
    departure = serializers.DateTimeField()
    spacing = serializers.ChoiceField(choices=[10, 25, 50])
    load = serializers.IntegerField(min_value=0, max_value=200000)

    def validate_departure(self, value):
        if not now()-timedelta(minutes=2) <= value <= now()+timedelta(days=6):
            raise serializers.ValidationError("Choose a departure within the next six days.")
        return value.astimezone(timezone.utc)

    def validate(self, attrs):
        origin, destination = attrs["origin"], attrs["destination"]
        if origin == destination:
            raise serializers.ValidationError("Choose two different locations for origin and destination.")
        if abs(origin[0] - destination[0]) > 180:
            raise serializers.ValidationError("Routes crossing the international date line are not supported.")
        if miles(origin, destination) < 1:
            raise serializers.ValidationError("Choose locations at least one mile apart.")
        return attrs


def provider_response(fn, *args):
    try:
        return Response(fn(*args))
    except NoData as error:
        return Response({"error": str(error)}, status=503)
    except (KeyError, IndexError, TypeError, ArithmeticError, AttributeError, ValueError):
        logger.warning("Malformed provider data", exc_info=True)
        return Response({"error": "Provider response was incomplete. Try a different trip."}, status=502)


class PlanView(APIView):
    throttle_scope = "plans"

    def post(self, request):
        trip = Trip(data=request.data)
        trip.is_valid(raise_exception=True)
        v = trip.validated_data
        return provider_response(providers.plan, v["origin"], v["destination"], v["departure"], v["spacing"])


class SearchView(APIView):
    throttle_scope = "cities"

    def get(self, request):
        name = request.query_params.get("q", "").strip()
        if not 2 <= len(name) <= 80:
            return Response({"error": "Enter 2–80 characters."}, status=400)
        return provider_response(providers.places, name)


def index(request):
    page = settings.BASE_DIR / "ui/dist/index.html"
    if not page.exists():
        return JsonResponse({"error": "Build the React client with npm run build in ui."}, status=503)
    return FileResponse(page.open("rb"), content_type="text/html; charset=utf-8")


urlpatterns = [
    path("", index),
    path("health/", lambda request: JsonResponse({"status": "ok"})),
    path("api/places/", SearchView.as_view()),
    path("api/plan/", PlanView.as_view()),
]
