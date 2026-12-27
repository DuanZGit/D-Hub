# AGENTS.md

## Git

- 远端 `origin`：GitHub `DuanZGit/D-Hub`（**公开**），默认分支 `master` — 公开仓库，不提交密钥/个人数据
- 提交信息：`type(scope): 中文描述`（feat/fix/chore/docs/refactor/perf/test/revert），一个提交一件事，只 `git add <具体路径>`
- 推送：`git push origin <分支>`；回滚一律 `git revert <sha>`，不改写历史、不 force push 主干（pre-push hook 拦截）
- 发版一轮内做完：改源码 → `node scripts/gen-packages.mjs` → `publish-all.mjs --check` 预检 → `publish-all.mjs <目标>` → `pi update` → `d_restart` → commit push；版本 patch +1，新功能才 minor；禁用裸 `npm publish`
