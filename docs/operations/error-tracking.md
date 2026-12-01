# Error tracking (KAN-125)

Set `SENTRY_DSN` on the server and during the client build. Render supplies the commit as `RENDER_GIT_COMMIT`. For a local development test set `SENTRY_RELEASE` to the output of `git rev-parse HEAD`. Keep the Sentry organization, project and build token in `SENTRY_ORG`, `SENTRY_PROJECT` and `SENTRY_AUTH_TOKEN` on the build service. Release artifacts use the same commit as the events.

In the team's Sentry project, create an issue alert for the first occurrence of a new issue and select the team email action. Verify the recipient in Sentry and turn off IP address storage. Record the received event ID and alert delivery time on the ticket after testing against a non-production project.

From the server directory with the development settings loaded, run `node -r dotenv/config -e "require('./src/lib/sentry').capture('server', new Error('development check')).then(console.log)"`. Confirm the release and environment in the event and inspect the event JSON. The acceptance check also includes resolving a client frame using the uploaded release artifacts.
