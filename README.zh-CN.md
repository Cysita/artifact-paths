# artifact-paths

[在线试用](https://cysita.github.io/artifact-paths/) · [下载离线网页](https://github.com/Cysita/artifact-paths/releases/download/v1.0.0/artifact-paths-offline.zip) · [版本和规则依据](README.md#which-versions) · [English](README.md)

在提交 GitHub Actions 工作流前，先用本地清单预演文件最终会下载到哪里。可以对比版本和选择条件，查看目录变化，也能追溯重名文件分别来自哪个上传步骤。

**离线网页**　完整解压离线包，双击 `artifact-paths/index.html`。保留同目录下的 `src` 和 `vendor` 文件夹。

**命令行**　[下载并解压源码](https://github.com/Cysita/artifact-paths/archive/refs/tags/v1.0.0.zip)，或克隆仓库。在项目根目录用 Node.js 18 或更高版本运行 `node cli.js`。两种方式均可离线使用，无需安装依赖、登录账号或启动服务器。

![同一个制品在两个版本中的下载路径对照](docs/preview.png)

## 先看这三个例子

- **One match**　`kit-l*` 只匹配到 `kit-linux`。点击左边的 `compass`，会看到它的包内路径一直是 `bin/compass`。下载动作从 v4.2.1 换到 v8.0.2 后，落点从 `out/kit-linux/bin/compass` 变成了 `out/bin/compass`。只上传一个制品再下载全部时也会出现这个变化，见 [#426](https://github.com/actions/download-artifact/issues/426)。
- **Conflict**　两个平台包里都有 `bin/compass`。打开合并后，两个文件都会写向 `out/bin/compass`。[#395](https://github.com/actions/download-artifact/issues/395) 记录了合并后文件内容损坏的情况。工具会列出两个来源，保留冲突提示。可以关闭合并或调整包内路径。
- **Roots**　删除没匹配到文件的 `site/manual.pdf` 这一行，观察 `pages/` 这层目录如何变化。多条正向路径一起决定上传根目录。`!` 排除规则不参与计算。

## 用自己的配置

1. 在 **Workflow steps** 粘贴或打开 YAML 片段，保留一到多个上传步骤和最后一个下载步骤。可带 `steps:`。先把表达式替换成具体值，去掉脚本、条件和无关步骤。可参考 [示例](examples/steps.yml)。
2. 在 **File list** 填写上传时的文件清单。每行写一个相对于工作区的文件名，目录分隔符用 `/`。构建产物尚未生成也可以列入。所有上传共用一份清单。
3. 左侧按 YAML 计算，右侧可试改版本、`name` 或 `pattern` 以及 `merge-multiple`。点击文件或在 **Check a path** 输入目标路径。展开 **Upload roots & archive contents** 检查遗漏原因和包内路径。**Export JSON** 可导出完整结果。

```sh
node cli.js
node cli.js examples/all.yml examples/files.txt --compare v5
node cli.js examples/steps.yml examples/files.txt --compare v8 --all --merge true
node cli.js examples/steps.yml examples/files.txt --compare v8 --expect out/bin/compass --json
node --test
```

提供试算参数时，退出码以试算结果为准。`0` 表示预演完成，包括模式匹配为空且未指定预期文件。`1` 表示路径冲突、上传失败、点名的制品不存在，或预期文件未安全落到指定位置。`2` 表示输入无效或超出支持范围。第三条命令会有意触发冲突。

## 适用范围和隐私

工具假设在空的 Linux 目标目录中解压 ZIP。支持相对路径、`*`、`?`、上传路径中的独立 `**` 段、多行路径和按顺序生效的 `!` 排除规则。只处理列出的版本，主版本号映射到固定快照。完整工作流、动态表达式、矩阵、跨运行下载、制品 ID、同名上传、覆盖上传和不解压模式不在范围内。详见 [英文说明及限制](README.md#scope-and-limits)。

工具仅读取主动提供的文本，不执行工作流，不访问 GitHub，不读取清单指向的真实文件，也不会创建模拟的下载目录。页面编辑内容仅保留在当前页面内。导出结果包含文件名及配置，分享前请检查。

项目使用 [MIT 许可](LICENSE)。附带的 js-yaml 解析器使用[独立的 MIT 许可](vendor/js-yaml.LICENSE)。
