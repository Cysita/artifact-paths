# artifact-paths

**See where GitHub Actions will put each file before you push.** Compare two download trees, trace a missing file back to its upload, and catch paths that two archives would write at once.

[Try it in your browser](https://cysita.github.io/artifact-paths/) · [Download the offline ZIP](https://github.com/Cysita/artifact-paths/releases/download/v1.0.0/artifact-paths-offline.zip) · [Sample inputs](examples/steps.yml) · [Supported versions](#which-versions) · [简体中文](README.zh-CN.md)

**Offline app** — Extract the entire offline ZIP and open `artifact-paths/index.html` in your browser. Keep the `src` and `vendor` folders next to `index.html`.

**CLI** — [Download and extract the source ZIP](https://github.com/Cysita/artifact-paths/archive/refs/tags/v1.0.0.zip) or clone this repository. Run `node cli.js` from the project root with Node.js 18+. Both tools work offline without installing packages, signing in or starting a server.

![Local preview showing kit-linux disappearing from the download path when a pattern selects one artifact](docs/preview.png)

In the demo, `pattern: kit-l*` selects just `kit-linux`. Only the action version changes.

```text
v4.2.1                         v8.0.2
out/                           out/
└─ kit-linux/                  ├─ bin/
   ├─ bin/                     │  └─ compass
   │  └─ compass               └─ LICENSE
   └─ LICENSE
```

Click **compass** on the left. The same source, `build/linux/bin/compass`, still enters the ZIP as `bin/compass`. The download drops a directory, so a later step looking for `out/kit-linux/bin/compass` will miss it.

## Three ways to break a path

Run these from the project root. They use [two upload steps and one download](examples/steps.yml) and [four filenames](examples/files.txt). The CLI prints a tree for the YAML and a second tree when given trial options.

### 1. Upgrade with just one artifact

[Issue #426](https://github.com/actions/download-artifact/issues/426) also occurs when downloading **all** artifacts and only one exists. The example below has one upload and no selector.

```sh
node cli.js examples/all.yml examples/files.txt --compare v5
```

The old target `out/kit-linux/bin/compass` becomes `out/bin/compass`. To keep a known path for one specific artifact, set `name: kit-linux` and `path: out/kit-linux` explicitly. Verify that choice with your own inputs.

### 2. Match two artifacts, then merge them

```sh
node cli.js examples/steps.yml examples/files.txt --compare v8 --all
node cli.js examples/steps.yml examples/files.txt --compare v8 --all --merge true
```

The first trial keeps a directory per platform. The second reports **exit 1** and shows both writers.

```text
! same-path conflict at out/bin/compass
  kit-linux  build/linux/bin/compass → out/bin/compass
  kit-macos  build/macos/bin/compass → out/bin/compass
```

[Issue #395](https://github.com/actions/download-artifact/issues/395) reports a file that differed from either input after a merge. There is no safe winner to predict. Keep separate folders, or make archive member paths unique before merging.

### 3. Match zero artifacts or lose an upload path

```sh
node cli.js examples/steps.yml examples/files.txt --pattern "docs-*" --expect out/bin/compass
node cli.js examples/roots.yml examples/site.txt
```

A pattern can return **zero files** and still succeed. The first command exits 1 because the expected file is missing. A missing explicit `name` fails even without `--expect`.

In the second example, `site/manual.pdf` matches nothing. Its presence in the **positive search paths** still moves the common root from `site/pages/` to `site/`. Try removing that line in the **Roots** example. A hidden draft and an excluded temporary file are listed separately.

## Use your own inputs

1. Paste or open a UTF-8 YAML snippet with one or more uploads and a single final download. A bare step list or a `steps:` wrapper works. Keep literal `uses` and `with` fields, plus optional step `name` and `id`. Remove unrelated steps and resolve variables first.
2. Provide a UTF-8 list with one workspace-relative file per line, including generated files as they would exist when uploaded. Use `/` separators. The preview assumes these uploads see the same file list and are the complete set of available artifacts.
3. Change the trial version, selector or merge setting. The left tree always follows the snippet. Click any file or type an expected path. Expand **Upload roots & archive contents** to see source-to-member mappings. The browser limits large displays and **Export JSON** retains the complete report.

For example, with a list containing `dist/web/index.html` and `dist/web/app.js.map`, the following snippet produces `public/index.html`.

```yaml
steps:
  - uses: actions/upload-artifact@v7
    with:
      name: site
      path: |
        dist/web/
        !dist/**/*.map
  - uses: actions/download-artifact@v8
    with:
      name: site
      path: public
```

### CLI

```sh
node cli.js STEPS.yml FILES.txt [options]
node cli.js examples/steps.yml examples/files.txt --compare v8 --expect out/bin/compass --json
node cli.js --help
```

| Option | Effect |
| --- | --- |
| `--compare REF` | Change only the trial download version, e.g. `v4.2.1`, `v5` or `v8.0.2`. |
| `--all`, `--name NAME`, `--pattern GLOB` | Pick one. Replaces the YAML selector in the trial. Quote globs in your shell. |
| `--merge true` or `--merge false` | Override `merge-multiple` in the trial. |
| `--expect FILE` | Check a workspace-relative target. Show source details or same-filename hints on each side. |
| `--json` | Print upload roots, omissions, destinations, sources, checks and any differences. |

With no filenames, the CLI loads the bundled demo. Without trial options, user-supplied files produce a single preview. Exit status follows the **trial** if present, otherwise the YAML.

| Exit | Meaning |
| --- | --- |
| 0 | Preview completed, including an empty pattern result without an expectation. |
| 1 | Unsafe targets, a failed upload, a missing named artifact or a failed expectation. |
| 2 | Unreadable, invalid or unsupported input. Diagnostics go to stderr. |

## Which versions?

The model follows these tagged sources. Major refs in the tool are fixed aliases for the listed snapshots. The tool never resolves moving tags online.

| Action | Major refs and corresponding snapshots | Additional accepted pins |
| --- | --- | --- |
| Upload | [v4 → v4.6.2](https://github.com/actions/upload-artifact/blob/v4.6.2/src/shared/search.ts#L126-L159), [v5 → v5.0.0](https://github.com/actions/upload-artifact/blob/v5.0.0/src/shared/search.ts#L126-L159), [v6 → v6.0.0](https://github.com/actions/upload-artifact/blob/v6.0.0/src/shared/search.ts#L126-L159), [v7 → v7.0.2](https://github.com/actions/upload-artifact/blob/v7.0.2/src/shared/search.ts#L126-L159) | [v7.0.0](https://github.com/actions/upload-artifact/blob/v7.0.0/src/shared/search.ts), [v7.0.1](https://github.com/actions/upload-artifact/blob/v7.0.1/src/shared/search.ts) |
| Download | [v4 → v4.3.0](https://github.com/actions/download-artifact/blob/v4.3.0/src/download-artifact.ts#L172-L179), [v5 → v5.0.0](https://github.com/actions/download-artifact/blob/v5.0.0/src/download-artifact.ts#L172-L181), [v6 → v6.0.0](https://github.com/actions/download-artifact/blob/v6.0.0/src/download-artifact.ts#L172-L181), [v7 → v7.0.0](https://github.com/actions/download-artifact/blob/v7.0.0/src/download-artifact.ts#L172-L181), [v8 → v8.0.2](https://github.com/actions/download-artifact/blob/v8.0.2/src/download-artifact.ts#L185-L194) | [v4.2.1](https://github.com/actions/download-artifact/blob/v4.2.1/src/download-artifact.ts#L114-L121), [v8.0.0](https://github.com/actions/download-artifact/blob/v8.0.0/src/download-artifact.ts#L185-L194), [v8.0.1](https://github.com/actions/download-artifact/blob/v8.0.1/src/download-artifact.ts#L185-L194) |

Here `member` means a file path **inside** the archive. The table assumes `path: out`.

| Selection | Checked v4 releases | Checked v5–v8 releases |
| --- | --- | --- |
| Exact `name` found | `out/member` | `out/member` |
| All or pattern, 1 match, merge off | `out/name/member` | `out/member` |
| All or pattern, multiple matches, merge off | `out/name/member` | `out/name/member` |
| One or more matches, merge on | `out/member` | `out/member` |

## Scope and limits

- **Uploads** use the parent for a single literal file, the directory for a directory input, and the literal prefix before the first wildcard segment for a glob. Multiple positive search roots use their common ancestor. Ordered `!` exclusions do not widen it. Use `|` for several patterns. Hidden files default to excluded. `if-no-files-found` supports `warn`, `ignore` and `error`.
- **Downloads** assume successful extraction of ZIP artifacts into an empty Linux workspace. `name` wins over `pattern`. Matching is case-sensitive. A leading dot in an artifact name needs a leading dot in a pattern. Destination checks detect duplicate files, file/directory overlaps and case-only portability risks. Checks only verify paths.
- **Syntax** covers simple relative paths with letters, numbers, combining marks, spaces within names, `.`, `_`, `@`, `+` and `-`. Use `*` and `?` inside a component, or `**` as a whole upload segment. Quote leading wildcards in YAML. Braces, ranges, extglobs, absolute paths, parent traversal and backslashes are outside this subset. For hidden ancestors, prefer a visible search root or set `include-hidden-files: true` intentionally.
- **Boundaries** exclude full workflows, expressions, scripts, conditions, scheduling, matrices, symlinks, existing destinations, cross-run lookups, IDs, duplicate artifact names, overwrites, unarchived files and skipped decompression. Unsupported inputs and unlisted versions stop the preview. ZIP permissions, service limits, digest validation and runner-specific filesystem behavior are outside the model.
- **Size** is bounded to 32 uploads, 4,096 input files, 128 upload rules, 131,072 rule/file pairs and 16,384 packed members. Each input path can have 64 components and 512 UTF-16 code units. Expected targets allow the combined destination, artifact and member paths, up to 129 components and 1,281 code units. YAML and manifest limits are 65,536 and 524,288 code units respectively.

## Privacy and tests

The CLI reads the two supplied text files or the bundled examples. The browser reads text you enter or explicitly open. Neither executes workflow steps, contacts GitHub, scans the listed files, or creates download directories. The page keeps edits in memory. JSON reports include filenames and settings, so review them before sharing.

Run `node --test` from the project root to exercise the layout rules, failure paths and real CLI entry point. These are local model tests. No live Actions run is required.

[MIT](LICENSE) · The bundled [js-yaml 5.6.1](https://github.com/nodeca/js-yaml/tree/5.6.1) browser build is distributed under its [own MIT license](vendor/js-yaml.LICENSE). This independent project has no affiliation with GitHub.
