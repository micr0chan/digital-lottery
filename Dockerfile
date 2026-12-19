FROM node:20-alpine
WORKDIR /app
COPY server.js ./
COPY index.html admin.html ./
ENV PORT=3000
VOLUME ["/app/data"]
EXPOSE 3000
CMD ["node", "server.js"]
