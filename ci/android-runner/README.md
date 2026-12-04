# Kage Android runners

Two GitHub Actions runners in Docker on the home PC. They build KageAmp and Kage (the Android
apps) for the release workflow ([.github/workflows/release.yml](../../.github/workflows/release.yml),
job `android`). They're faster than GitHub's runners and keep their caches between builds.

- **Names:** containers `kage-android-runner-1` and `-2`. They show up in GitHub (repo
  **Settings → Actions → Runners**) under the same names, with the label `kage-android`.
- **Scope:** they're registered to the `Pacific-White-Knight/kage` repository only, not the
  organization, so nothing else runs on them.
- **Separate from `gh-runner-linux`:** that is the organization's runner, set up elsewhere for
  another project. Nothing here touches it. Its compose project, image and volumes are all
  different.
- **Two at once:** a push that changes `shared/` rebuilds both apps, and they build at the same time.

## What's in here

| File | What it is |
| --- | --- |
| `Dockerfile` | Ubuntu 24.04, the GitHub runner, Java 17 and the Android SDK packages the apps build with (`ANDROID_PACKAGES`). |
| `entrypoint.sh` | Registers the runner on its first start, keeps the registration in a volume, and runs it. |
| `docker-compose.yml` | The two runners, their resource caps (12 CPUs and 16 GB each; the PC has 32 and 94 GB) and their volumes. |
| `.env.example` | Copy it to `.env` for a registration token. Only needed the first time. `.env` is git-ignored. |

Everything the runners write goes to named Docker volumes, which live on the Linux disk inside
Docker Desktop's WSL2 VM. That is much faster than folders mounted from `C:`. Nothing is mounted
from Windows, and the runners can't reach Docker: no socket is mounted.

| Volume | Holds |
| --- | --- |
| `kage-android-runner_work-1`, `_work-2` | The checkout, the Node and Java the job installs (tool cache), and job temp files. |
| `kage-android-runner_state-1`, `_state-2` | The runner's registration (`.runner`, `.credentials`). Delete it and the runner needs a new token. |
| `kage-android-runner_gradle-1`, `_gradle-2` | Gradle's downloads and caches. This is what saves the most time. One per runner: Gradle locks its cache between processes on one machine, which two containers aren't, so a shared one made a build time out waiting for the other ("Timeout waiting to lock journal cache"). |
| `kage-android-runner_npm` | npm's download cache, shared. |

## Everyday commands

Run these in this folder (`ci/android-runner`). In WSL it's `/mnt/c/...`, or use Docker Desktop.

```sh
docker compose ps                 # running?
docker compose logs -f            # what they're doing ("Listening for Jobs", "Running job: ...")
docker compose restart            # restart both
docker compose down               # stop both (registration and caches are kept)
docker compose up -d              # start again
```

They restart by themselves when Docker Desktop starts (`restart: unless-stopped`). If you
stopped them with `docker compose down`, they stay stopped until you run `up -d`.

## First start, or after deleting a state volume

A runner registers itself with GitHub on its first start. That needs a registration token, which
lasts one hour.

```sh
cp .env.example .env
# Put a token in .env, after RUNNER_TOKEN=:
gh api -X POST repos/Pacific-White-Knight/kage/actions/runners/registration-token --jq .token
docker compose up -d --build
docker compose logs -f            # "Registered kage-android-runner-1 ..." then "Listening for Jobs"
```

Then empty `RUNNER_TOKEN` in `.env` again. Later starts use the saved registration and need no
token.

Check that GitHub sees both runners online:

```sh
gh api repos/Pacific-White-Knight/kage/actions/runners --jq '.runners[] | "\(.name) \(.status) \(.labels | map(.name) | join(","))"'
```

### Registering a runner again

Do this if a runner shows "Not registered yet", or GitHub has removed it (after about 14 days
offline). Remove it in GitHub if it's still listed, then:

```sh
docker compose down
docker volume rm kage-android-runner_state-1 kage-android-runner_state-2   # or just one
# Put a fresh token in .env, as above
docker compose up -d
```

## Changing what's installed

- **Android SDK** (a new compileSdk, build tools, NDK or CMake for the apps): change
  `ANDROID_PACKAGES` in the `Dockerfile`. The versions the apps need are in react-native's
  `gradle/libs.versions.toml` under `node_modules`, and in the CMake pin in
  `kageamp/scripts/build-apk.js`. If something is missing, Gradle may install it at build time
  anyway, but that is slower and the download is lost when the container is recreated.
- **GitHub runner:** the runner updates itself while it runs. To build a newer one into the image,
  change `RUNNER_VERSION` and `RUNNER_SHA256` (both are on the runner's release page,
  github.com/actions/runner/releases).
- **Node and Java versions:** these come from the workflow (`setup-node`, `setup-java`), not
  the image.

After a change, rebuild:

```sh
docker compose up -d --build
```

The registration and the caches survive a rebuild because they're in volumes.

## When the runners are off

The `android` job waits in the queue for a `kage-android` runner. GitHub cancels it after 24
hours. To build on GitHub's runners instead (about 14 minutes an app):

- Go to **Actions → Release apps → Run workflow**.
- Set **android_runner** to `github`.
- Choose the apps.

To make GitHub's runners the default again, change the job's `runs-on` in `release.yml` back to
`ubuntu-latest`.

## Security

The repository is public. That's why these choices were made:

- **Only the release workflow uses the runners.** It runs on pushes to `main` and on manual runs.
  It has no `pull_request` trigger, so a pull request from a fork can't run code here.
  - Don't add `runs-on: [self-hosted, ...]` to a workflow that runs on `pull_request`.
  - Keep **Settings → Actions → General**, approval for fork pull request workflows, at
    requiring approval for outside contributors.
- **The runner can't take over the PC.** It is an unprivileged user (no sudo) in a container,
  with no Docker socket and no Windows folders mounted.
- **The signing key doesn't stay on disk.** The job writes the Android key to `$RUNNER_TEMP`, and
  its last step deletes it.

## Troubleshooting

- **Job stays "Waiting for a runner"**:
  - Check that the containers are running: `docker compose ps`.
  - Check that GitHub sees them: the `gh api` command above.
  - Docker Desktop must be running. It starts at sign-in.
- **`Not registered yet and RUNNER_TOKEN is empty`**: put a fresh token in `.env` (see "First
  start").
- **`Http response code: NotFound` / registration failed**: the token is older than an hour. Get
  a new one.
- **Build out of disk**: the volumes grow with the Gradle cache.
  - See how big they are: `docker system df -v`.
  - Clear the Gradle cache (the next builds are slower):
    `docker compose down; docker volume rm kage-android-runner_gradle-1 kage-android-runner_gradle-2; docker compose up -d`.
- **Something odd in a checkout**: each job cleans its checkout (`actions/checkout`). To start
  completely fresh, remove the work volumes the same way.
