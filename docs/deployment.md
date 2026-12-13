# Deploying MissionFlow AI

This guide uses Render Docker hosting for the API, Neon for persistent PostgreSQL and a Netlify static site for the React frontend. Create the services only when deployment is approved. Review the selected plans and limits before provisioning. Render free instances can sleep when idle, and the free Render database expires. Neon has a separate free Postgres allowance suitable for a course deployment, subject to its current limits. [Render free services](https://render.com/docs/free) · [Neon plans](https://neon.com/pricing) · [Netlify plans](https://www.netlify.com/pricing/)

## 1. Prepare the source

Run the local verification in the README, including Alembic against an empty database. Review `git status --ignored --short` and confirm that `backend/.env` and local data are ignored. Put the application source in the Git repository you intend to deploy. Keep the default branch protected as appropriate. The checked-in YAML and TOML contain public options and names only.

## 2. Provision persistent PostgreSQL

1. Create a free Neon project and database dedicated to MissionFlow. Choose a region close to the API service. Keep the project's connection string as a secret.
2. Open the Neon connection panel and choose the **direct** connection string for migrations and for this single-worker course deployment. A typical redacted value is `postgresql+psycopg://USER:PASSWORD@HOST/DATABASE?sslmode=require`. Preserve the TLS settings supplied by Neon and the URL encoding of credentials. The Backend accepts either `postgresql+psycopg://` or the standard `postgresql://` prefix.
3. Give the Backend database role permissions to create and alter tables in the project's schema, since the Docker startup runs migrations. Before migrating a database that already serves users, take a provider backup or verified `pg_dump` and test the upgrade on a database copy. Store backup artifacts outside source control. [Neon connection strings](https://neon.com/docs/connect/connect-from-any-app)

## 3. Configure and deploy the Backend

Create a Render **Web Service**, connect the repository, select the **Docker** runtime, and use the Free instance type for course testing. Use `backend` as Root Directory, `./Dockerfile` as Dockerfile Path, and `/ready` as Health Check Path. Alternatively import `render.yaml` as a Blueprint and review the resources before creating them. The service's Docker command runs `alembic upgrade head` and starts Uvicorn on Render's assigned `PORT`. [Render Docker deployments](https://render.com/docs/docker) · [Render Blueprint specification](https://render.com/docs/blueprint-spec)

Set the following in Render's service environment settings. Render injects the secret values at runtime.

| Variable | Value |
| --- | --- |
| `ENVIRONMENT` | `production` |
| `DATABASE_URL` | The Neon direct PostgreSQL URL with TLS |
| `JWT_SECRET` | At least 32 unpredictable characters, unique to this environment |
| `CORS_ORIGINS` | Exact HTTPS frontend origin, e.g. `https://YOUR-SITE.netlify.app`, with no trailing slash. If provisioning the frontend URL later, start with a reserved intended origin and then update it. |
| `AI_PROVIDER` | `gemini` |
| `GEMINI_API_KEY` | The AI Studio key for the verified Free-tier Google Cloud project |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite`, or the explicitly verified model identifier |
| `ENABLE_DEMO_SEED` | `false` |
| `AI_REQUESTS_PER_MINUTE` / `AI_INPUT_TOKENS_PER_MINUTE` / `AI_REQUESTS_PER_DAY` | Local app guard rails. Initial values are `15`, `250000`, and `500`. Use the actual project limit where lower. |

Generate a production JWT signing key using a password manager or `python -c "import secrets; print(secrets.token_urlsafe(48))"` in a private terminal. Treat it as a secret. Keep one app instance and one Uvicorn worker for the per-process usage guard. Google still enforces its shared project quota. Use the free-tier Google project verified in AI Studio and keep Gemini credentials on the API service. [Render environment variables](https://render.com/docs/configure-environment-variables) · [Gemini API rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)

Equivalent Docker commands for a container host where secrets are already configured in an ignored production environment file:

```sh
docker build -t missionflow-api:v4 ./backend
docker run --rm --env-file /secure/missionflow-api.env -p 127.0.0.1:8000:8000 missionflow-api:v4
```

The hosting service should terminate HTTPS and proxy the request to the container. For a self-managed host, configure TLS, rate limiting and trusted proxy addresses at its reverse proxy. Keep the database off the public application network unless its managed connection requires public TLS.

## 4. Configure and deploy the Frontend

In Netlify, import the repository as a site. The checked-in `netlify.toml` specifies the `frontend` base folder, `pnpm build`, `dist`, and SPA routing. Set the public build variable `VITE_API_BASE_URL=https://YOUR-API.onrender.com/api/v1`. Deploy the static site, and update Render's `CORS_ORIGINS` to the exact HTTPS site address. Run the same build locally with the public variable set if uploading the generated `frontend/dist` manually. [Netlify build configuration](https://docs.netlify.com/build/configure-builds/file-based-configuration/) · [Netlify environment variables](https://docs.netlify.com/build/environment-variables/overview/)

For a standalone container deployment, the included frontend Dockerfile defaults to a same-origin Nginx `/api/` proxy. Deploy it on the same private container network as the API or set `API_UPSTREAM` to the trusted internal Backend service URL. Serve the public frontend through an HTTPS ingress. The frontend build can be verified locally with:

```sh
docker build -t missionflow-web:v4 ./frontend
```

## 5. Verify after rollout

```sh
curl --fail https://YOUR-API.onrender.com/health
curl --fail https://YOUR-API.onrender.com/ready
curl --fail https://YOUR-SITE.netlify.app/events/example/overview
curl -i -X OPTIONS https://YOUR-API.onrender.com/api/v1/events \
  -H "Origin: https://YOUR-SITE.netlify.app" \
  -H "Access-Control-Request-Method: GET"
```

Check that the site uses HTTPS and the preflight allows the exact frontend origin. Verify that an unlisted origin receives no access-control allowance. Create two separate accounts and verify empty portfolios and ownership isolation. Walk through manual creation, validated scheduling, activation and history. Restart the service, sign in again and confirm the records in Neon persist. Then verify the configured Gemini model with `python -m app.scripts.verify_gemini` in a secure Backend environment and follow the four-workflow walkthrough in the README. Record safe request IDs, model/role logs and observed quota responses. Free-tier cold starts can affect verification time.

A rollback to the prior application release may require restoring a pre-migration database copy. The v4 migration intentionally has no destructive automated downgrade. Keep production credentials, backups and local DB files outside the Git repository.
