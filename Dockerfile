# One container runs the website (PORT, default 8080) and the API (4000, internal).
# Build: docker build -t d2c-logistics .
# Run:   docker run -p 8080:8080 --env-file .env d2c-logistics   (DATABASE_URL is required)
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
ENV TZ=Asia/Kolkata NODE_ENV=production PORT=8080
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --prod=false
COPY . .
# prisma generate needs a database address shape at build time only; no database is contacted.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm run build
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s CMD node -e "fetch('http://localhost:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "start.sh"]
