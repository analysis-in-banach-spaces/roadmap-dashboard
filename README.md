# Analysis in Banach Spaces dashboard

[Open the dashboard](https://analysis-in-banach-spaces.github.io/roadmap-dashboard/)

The dashboard follows Chapters 1–5 of Volume I and the first two chapters of Volume II, Random sums in Banach spaces (Chapter 6) and Type and cotype of Banach spaces (Chapter 7). Each volume has its own row. Each implementation pull request is credited once to its submitting account and primary chapter. The PR ledger links to every source and includes the original roadmap submissions and their approvals.

## Data and updates

The frozen ledger in `data/baseline.json` reproduces the public leaderboard at 11:42 UTC on 8 December 2026. Its 236 records include 159 landed implementations, 54 open implementations, 20 closed unmerged implementations and three original roadmaps. Historical report-backed landings use the recorded closure time when a separate promotion time was unavailable.

Live snapshots add subsequent roadmap submissions from `data/roadmap-additions.json`. While a proposal is open, its card links to the submission and the collector checks GitHub for a merge on each refresh. After a merge, the dashboard records the approval when available and lists published layers as unassessed until Tau Ceti reports on them. Adding a chapter triggers a full history check on each forge.

GitHub Actions schedules checks of GitHub, Forgejo and the public Tau Ceti assessments at 28 and 58 minutes past each hour. It rechecks historical chapter searches and closed submissions on the first successful collection of each UTC day. The `dashboard-data` branch stores the last successful data for each source and the observed PR transitions. A failed source keeps its last verified rows and timestamp.

**Check for updates** reads the latest saved snapshot directly from GitHub and displays the result. The page checks automatically every minute while visible and falls back to the data branch if the Pages copy is late or unavailable. For a new collection, maintainers can select **Refresh sources on GitHub**, choose **Run workflow** on `main` and confirm. The dashboard checks every ten seconds for the next ten minutes while visible after opening that link.

Each regular refresh also starts a day of backup checks on GitHub. The `dashboard-refresh-timer` repository environment has a 30-minute wait timer. The standby workflow waits for one interval at a time and calls the same publisher if the data is at least 30 minutes old. A new regular run replaces the previous standby window. A separate eight-hour schedule can queue the next window. If both GitHub schedules miss a full day, a maintainer can restart coverage by running the refresh workflow.

Membership uses the explicit target marker, the PR’s roadmap declaration or its chapter label. A chapter merge report can establish ownership and landing. A native merge to the library’s main branch or its trusted queue confirmation also establishes landing. The two forges use distinct PR identities. A source outage, an unassessed layer and a zero count have distinct displays.

Layer states follow Tau Ceti’s assessment at the named library commit. A newer report from the roadmap repository is accepted when its topic, layer identifiers and README hash agree with the official export. Open the dated assessment for its mathematical context. [Tau Ceti roadmaps](https://taucetiproject.org/structure.html) · [Roadmap repository](https://github.com/TauCetiProject/TauCetiRoadmap)

## Local use

Python 3.11 or later runs the collector with the standard library. Node 20 or later runs the frontend model tests. Run these commands from the repository root.

```sh
python3 -m unittest discover -s tests
node --test tests/model.test.mjs
python3 scripts/collect.py --baseline-only
python3 -m http.server 8000 --directory site
```

Open `http://localhost:8000`. For live data, set `GITHUB_TOKEN` to an account token with public read access and run `python3 scripts/collect.py --previous site/dashboard.json`. The unmodified workflow uses GitHub’s repository token. A manual workflow run can request a full reconciliation. Under the repository’s Pages settings, choose GitHub Actions as the publishing source.
