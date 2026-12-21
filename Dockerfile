FROM oven/bun:1.4.2
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile && bun run build
# The server runs as the image's bun user, not root. Its database folder must already belong to bun:
# a new volume mounted there copies that owner, otherwise it would be root's and the server could not write.
RUN mkdir -p data && chown bun:bun data
USER bun
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
EXPOSE 3000
CMD ["bun", "run", "start"]
