# Container base image for the application layers.
FROM node:24-alpine

WORKDIR /app

# Copy the application code.
COPY app.js .

# The app listens here; Lambda routes MicroVM ingress to 8080 by default.
EXPOSE 8080

# Start the app. Lambda snapshots the fully-initialized running state.
CMD ["node", "app.js"]
