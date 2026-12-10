# Deploy to Fly.io

Run all commands from the repository root (`/home/mikomi/mv-project`). The root Dockerfile builds the React client and runs the Express/API server.

## From the repository root

1. Install and authenticate Fly:

   ```bash
   flyctl auth login
   ```

2. Create or update the app:

   ```bash
   flyctl launch --copy-config --name mv-project --region iad
   ```

3. Create a persistent SQLite volume if you want answers and rooms to survive machine restarts:

   ```bash
   flyctl volumes create mv_data --region iad --size 1
   ```

   Mount it in `fly.toml`:

   ```toml
   [[mounts]]
     source = "mv_data"
     destination = "/app/data"
   ```

4. Deploy:

   ```bash
   flyctl deploy
   ```

If you previously deployed an image that failed with `GLIBC_2.38 not found` for `sqlite3`, force a clean rebuild:

```bash
flyctl deploy --no-cache
```

Set `VITE_API_URL` during the frontend build if the API is hosted separately. With this Dockerfile, the API and frontend share the same origin, so `VITE_API_URL` is optional.
