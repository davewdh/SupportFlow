# Deploy SupportFlow

## Release layout

The Render Blueprint provisions one public Docker web service, one Docker background worker, PostgreSQL 17 and a Redis-compatible Key Value instance. The public image serves the built React app, REST API, and Socket.IO from the same HTTPS origin. The worker runs the same release image with a different start command.

The database and queue accept private-network connections. Key Value uses `noeviction` for queued work. The web service applies Prisma migrations in its pre-deploy command and exposes `/api/v1/health/ready` for the deployment health check. Subsequent source deploys wait for GitHub checks to pass. The Blueprint provisions paid resources in Ohio. Review the Dashboard estimate before creating them. [Blueprint reference](https://render.com/docs/blueprint-spec) · [Render pricing](https://render.com/pricing)

## GitHub and Render

1. Create an empty GitHub repository for SupportFlow. Use the desired visibility and connect the local repository as `origin`.
2. Push `main` and check that the `verify` and `release-images` Actions jobs pass. The second job builds and runs both container images, applies migrations with the release image and checks the API, worker, and client-side routing.
3. In the Render Dashboard, connect the GitHub account, select **New → Blueprint**, and select the SupportFlow repository and branch. Confirm the price and the intended workspace. If a service name is already in use, update the name and matching references before syncing.
4. Supply `SMTP_URL` and `MAIL_FROM` for both the web service and worker. Use a verified sender from your email provider. For SMTP use `smtps://` on port 465 or `smtp://` on port 587 with STARTTLS required by the provider. URL-encode credentials containing special characters. The Blueprint generates the JWT secret and wires the private database and queue URLs. [Render SMTP rules](https://render.com/articles/can-i-send-email-over-smtp-from-render)
5. Confirm the pre-deploy migration, web health check, and worker startup in the service logs. Test the application using the assigned HTTPS address. On Render the app uses `RENDER_EXTERNAL_URL` when `WEB_ORIGIN` is unset. Set `WEB_ORIGIN` to the exact HTTPS origin if using a custom domain. Verify that the ingress forwards the client address in the expected two-hop chain for the configured `PROXY_TRUST_HOPS`. [Render environment variables](https://render.com/docs/environment-variables) · [Render ingress](https://render.com/articles/how-render-handles-ddos-attacks)

For an empty GitHub repository, the Git commands are:

```sh
git remote add origin <github-repository-url>
git push -u origin main
```

If `origin` already exists, inspect it with `git remote -v` and confirm it points to the intended repository. Keep local `.env` files and deployment credentials outside Git.

## Hosted smoke check

- Open `/login` and verify that a direct visit and page reload both render the app.
- Check that `/api/v1/health/ready` returns a successful response and API locations still return JSON.
- Register with an inbox you control, verify the account, create a workspace, and invite a second account.
- Assign a ticket. Check the second account receives a live notification, then resolve the ticket and download a CSV as the owner.
- Check the worker logs for errors and the Render database and Key Value metrics for capacity.

For an optional synthetic demo, open the Render web service shell and run `npm run db:seed:release -w @supportflow/api` with `DEMO_PASSWORD` supplied privately for that command. The demo creates two isolated workspaces with owner and agent accounts. See the [README](README.md) for usernames. Use a separate demo environment and share access only as intended. The seed is idempotent and leaves existing demo passwords in place.

## Container commands

Build both images from the repository root:

```sh
docker build -f apps/api/Dockerfile -t supportflow-api .
docker build -f apps/web/Dockerfile -t supportflow-web .
```

The API image listens on `10000` by default and includes the built SPA. Override its command with `node apps/api/dist/worker-main.js` for a worker. Use `npm run db:migrate` as a release task before starting a version that requires new tables. The standalone web image listens on `8080`. Set `API_UPSTREAM` to a reachable API address such as `api:10000`. It proxies `/api` and `/socket.io` and serves the SPA for browser routes.

To run the same disposable container test used in CI, ensure the local service ports in `compose.yaml` and ports 8080 and 10000 are free. Create `.env` from `.env.example` if needed, then run `sh scripts/release-smoke.sh`. The test removes the containers and volumes it creates.

## Rollback and AWS mapping

Use a known-good deploy to roll back a service. Check schema compatibility before reverting the API and worker. Prisma deploy applies forward migrations. For an incompatible data change, restore or recover to a separate database first and validate it before routing traffic. Back up the database ahead of destructive schema changes.

On AWS, run the web/API image and worker as separate ECS Fargate services. Route HTTPS and WebSockets through an Application Load Balancer. Use RDS PostgreSQL, a Redis-compatible ElastiCache instance for BullMQ, Secrets Manager for credentials, and CloudWatch for logs. Run the migration command as a one-off ECS task. The standalone web image is available if the web and API need independent releases. [ECS load balancing](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-load-balancing.html)
