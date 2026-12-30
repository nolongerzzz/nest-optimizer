# Live preview site for `claude-wip`

`main` is published at <https://nolongerzzz.github.io/nest-optimizer/>.
`claude-wip` is published at <https://nolongerzzz.github.io/nest-wip/>.

## Why it needs a second repository

GitHub Pages builds **one site per repository**, from a single publishing
source. There is no per-branch preview URL, and no Pages setting that serves
`main` and `claude-wip` at two URLs from one repo. The two supported ways to
get a second URL are a subdirectory of the same site (which means committing
build output to `main`, and `main` is protected and off-limits per
`HANDOFF.md`) or a second repository with its own Pages site. This uses the
second repository.

`main`, its Pages configuration, and its published site are never touched.

## How it works

1. You push to `claude-wip`.
2. `.github/workflows/mirror-wip-pages.yml` assembles the site from the
   tracked files on `claude-wip` - not the whole repository: it leaves out `.github/`, `tools/`, `docs/`, package files and `fixtures/`
   except the three paths the app fetches at run time
   (`fixtures/bambu-templates/`, `fixtures/print-planner/`,
   `fixtures/supports/simple_overhang_p1s.gcode.3mf`; app-print.js and
   nso-3mf.js). About 18 MB, down from 48. The step fails, and nothing is
   pushed, if `index.html` or one of those paths is missing, or if the site
   holds a symbolic or hard link (Pages rejects both). It then adds a
   generated `.github/workflows/pages.yml` and `README.md`. **If the app starts
   fetching another fixture, add it to the keep list in that step**, or the
   preview will 404 on it.
3. It force-pushes that tree to `main` of `nolongerzzz/nest-wip`.
   The preview repo is a disposable snapshot with a single commit, not history.
4. That push triggers `pages.yml` in the preview repo, which deploys the repo
   root (which is only the site now) to that repo's own Pages site.

**Do not change `.github/preview-site/pages.yml` without checking the token.**
The push is made with a personal access token, and GitHub rejects a push from
a PAT that creates or changes a workflow file unless the token has the
`workflow` scope (fine-grained: Workflows, read and write). The mirror pushes
the same `pages.yml` every time, so the scope has never been needed - a change
to it fails the "Push to the preview repository" step with `refusing to allow a
Personal Access Token to create or update workflow`. Give the token that scope
first, then change the file.

The other way round also works, and needs no token change: put the new
`pages.yml` on `main` of the preview repo first (with credentials that may
write workflows), then land the identical file here. The next mirror push
carries a `pages.yml` that matches what is already there, so it is accepted.

The push uses a personal access token rather than the built-in `GITHUB_TOKEN`,
both because `GITHUB_TOKEN` has no access to another repository and because
pushes made with it deliberately do not trigger workflows in the target repo.

## One-time setup

Three steps. Steps 1 and 3 are done. Only step 2 (the token) is outstanding;
until it exists the mirror cannot run on its own.

### 1. Create the preview repository -- DONE

<https://github.com/nolongerzzz/nest-wip> exists and is empty. Nothing to do.

If it is ever recreated, it must be **public** (Pages on a private repo needs a
paid plan, and the source repo is already public) and **empty** -- no README,
`.gitignore` or licence, since the first mirror run force-pushes over the
default branch. The name must match `PREVIEW_REPO` in the mirror workflow.

### 2. Create the token and store it as a secret

Create a fine-grained PAT at
<https://github.com/settings/personal-access-tokens/new>:

- **Resource owner:** `nolongerzzz`
- **Repository access:** Only select repositories -> `nest-wip`
- **Permissions:** Repository permissions -> **Contents: Read and write**
  (nothing else is needed)
- **Expiration:** your call -- the mirror job fails loudly when it lapses

Then add it to **this** repo at
<https://github.com/nolongerzzz/nest-optimizer/settings/secrets/actions/new>:

- **Name:** `WIP_PAGES_TOKEN`
- **Value:** the token

### 3. Enable Pages on the preview repo -- DONE

Already set. If the repo is ever recreated, go to <https://github.com/nolongerzzz/nest-wip/settings/pages> and set
**Build and deployment -> Source** to **GitHub Actions**. One click, once.

This cannot be automated. The deploy workflow asks `actions/configure-pages`
to create the site with `enablement: true`, but creating a Pages site needs
admin rights that the workflow's `GITHUB_TOKEN` does not have, so it fails with
`Create Pages site failed. Error: Resource not accessible by integration`.
Once the source is set by hand, `configure-pages` finds the existing site and
succeeds on every later run.

## First run

Push anything to `claude-wip`, or run the workflow manually from
<https://github.com/nolongerzzz/nest-optimizer/actions/workflows/mirror-wip-pages.yml>.

Watch both halves: the mirror run in this repo, then the deploy run in
`nest-wip`. The first deploy takes a couple of minutes because it
creates the Pages site; later ones are faster. The site is then live at
<https://nolongerzzz.github.io/nest-wip/>.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `WIP_PAGES_TOKEN is not set` | Step 2 not done, or the secret is named differently |
| Mirror push 403s | Token lacks **Contents: Read and write**, expired, or does not list `nest-wip` |
| Mirror is green, no deploy run in the preview repo | Actions disabled in the preview repo, or the token used was a `GITHUB_TOKEN` rather than a PAT |
| `Create Pages site failed ... not accessible by integration` | Step 3 not done. Set the Pages source to **GitHub Actions** by hand; the token cannot create the site |
| Site 404s | First deploy has not finished yet; check the deploy run in the preview repo |
| Deploy logs `Found 0 artifact(s)` / `No artifacts named "github-pages" were found` | The artifact listing lagging behind the upload. `pages.yml` waits and retries twice, so the job only fails if all three attempts miss; re-run it |
| Deploy sits on `Current status:` (blank) until `Timeout reached` | A Pages deployment of that commit was left behind by a cancelled run. `pages.yml` no longer cancels deploys under way; if it still happens, push a new commit to `claude-wip` rather than re-running, so the deployment gets a new id |

## Notes

- Excluded from the preview: `.github/` and `tools/` (the Node and Python test
  harness). Everything else tracked on `claude-wip` ships, including
  `library/`, `vendor/`, `cth/`, `fixtures/` and `docs/`.
- All asset paths in `index.html` are relative, so the site works correctly
  under the `/nest-wip/` path prefix.
- To rename the preview repo, change `PREVIEW_REPO` in
  `.github/workflows/mirror-wip-pages.yml` and re-scope the token.

## Which machine builds it

The mirror job runs on GitHub's runner unless the repo variable `CI_RUNNER` is `self-hosted`
(Settings -> Secrets and variables -> Actions -> Variables), the switch `test.yml` uses: then it
runs on the owner's runners (`[self-hosted, nso]`). With the variable set and no runner online,
the job waits. The Pages build that follows runs in the preview repository, on GitHub's runner
either way.
