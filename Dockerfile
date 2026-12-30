FROM node:22-bookworm-slim AS ui
WORKDIR /ui
COPY ui/package*.json ./
RUN npm ci --no-fund --no-audit
COPY ui/ ./
RUN npm run build && npm test

FROM python:3.14-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8000
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt "gunicorn>=23,<27" "redis>=5,<9" && useradd --create-home wayline
COPY server/ server/
COPY --from=ui /ui/dist/ ui/dist/
USER wayline
WORKDIR /app/server
RUN python manage.py check && python manage.py test
EXPOSE 8000
CMD ["sh","-c","exec gunicorn planner.wsgi:application --bind 0.0.0.0:$PORT --workers ${WORKERS:-2} --threads 4 --timeout 100 --access-logfile - --access-logformat '%(m)s %(U)s %(s)s %(L)s'"]
