# Wayline • 6-minute Loom outline

Use the hosted build after checking the live integration. Record your screen with your own explanation. Use the actual numbers visible on screen.

| Time | Show and explain |
| --- | --- |
| 0:00–0:35 | Introduce the decision. A driver wants to know what the road will be like when the truck gets there. Point out that the initial trip is a simulation. |
| 0:35–1:25 | Select Live routing. Search for two cities, pick the results, set tomorrow’s departure, 28,000 lb and 25 miles. Start planning. Describe the general driving profile and its limitations. |
| 1:25–2:15 | Compare route times, distances and worst risks. Open the recommendation. Show how the severe and high mileage figures determine the outcome. If risk is tied, explain the next tie-breaker. |
| 2:15–3:00 | Open a checkpoint far enough along the route that its time differs from departure. Read the ETA and weather. Compare it with a neighbouring checkpoint. Show the final partial interval. |
| 3:00–3:45 | Play the forecast, then jump to +24h and +48h. Explain that this layer compares conditions at one moment while dots use each stop’s ETA. Turn it off to compare road geometry. |
| 3:45–4:40 | Return to the labelled sample using Reset. Expand the US-12 option and find the 150-mile stop. At 08:00 and 25-mile spacing it shows 47 mph. Compare 30,000 lb with 30,001 lb. That option should switch from Severe to No Travel. Inspect the route by name because its ranking may change. |
| 4:40–5:25 | Show engine.py, providers.py and model.ts. Explain the distinction between distance and duration, batch weather calls and the No Travel exclusion. Show passing tests. |
| 5:25–6:00 | Show a validation case, then recover. Mention that a missing forecast never becomes Low risk. Finish with what you would validate before fleet use, including truck-specific routing and reliability under load. |

## Before submitting

- Open a fresh browser session with the published URL, run the smoke check and confirm the map tiles, attribution and three real options. Check mobile layout and date entry.
- Confirm the selected route changes when clicking a line or card, and the 10, 25 and 50 mile intervals change the number of checkpoints.
- Look at adjacent forecast hours on a longer trip. Check that dragging the slider triggers no new provider requests. Confirm an unavailable service leaves an explicit warning.
- Review CI, remove secrets and ensure the repository can be cloned. Give the reviewer access to the repository, hosted app and 5–10 minute Loom. Test all links in a signed-out window.

## Engineering feedback

The most persuasive demonstration is the one-pound threshold change above. It shows how the same wind forecast can produce a different decision. Explain why an all-blocked trip gives no recommendation. Avoid claiming the prototype validates bridge limits or commercial truck safety.

The largest release risks are live provider availability, tile loading, routing profile limitations and unmeasured browser performance. Benchmark the hosted app with representative trips, record cold and warm latency and confirm performance on a mid-range phone. Use mocked upstream services for any volume testing.
