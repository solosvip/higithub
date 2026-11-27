# 产品名 HiGitHub，内部代号 hotgithub

页面文字、提示语、GitHub 授权页上的应用名、文档和导出文件名使用 HiGitHub。全小写的 `hotgithub` 是内部代号，用于包名、SQLite 文件及备份前缀、Docker 镜像与 Compose 服务名、登录凭证名和应用内部通信标记。

保留内部代号有助于保持数据、备份和登录的兼容性。仅改变产品文案时，不应顺带改存储标识。`npm run lint:name` 检查给人看的地方是否混入旧名，同时允许全小写的内部代号。
