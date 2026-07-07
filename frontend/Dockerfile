# ---------------------------------------------------------------------------
# frontend/Dockerfile
# Serves the static HTML/JS dashboard using Nginx.
#
# Course Outcome 6 — Containerisation:
#   The frontend is packaged as a separate Docker image from the backend,
#   demonstrating microservice separation and independent deployment.
# ---------------------------------------------------------------------------

FROM nginx:1.25-alpine

# Copy static dashboard files into Nginx's web root
COPY . /usr/share/nginx/html

# Custom Nginx config — proxy /api/* calls to the backend service
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
