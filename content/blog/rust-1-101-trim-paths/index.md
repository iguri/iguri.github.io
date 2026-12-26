---
title: "发给别人的 Rust 二进制，别带着你的家目录：1.101 的 trim-paths"
date: 2026-12-26T19:05:00+08:00
summary: "Rust 1.101 的 trim-paths 能把 panic 里的本机路径换成 /cargo/deps；它管不住 env! 和旁边的 .trim-paths.json。"
tags: ["Rust", "Cargo", "可复现构建"]
categories: 分享安利
author: "甲拉古日"
slug: "rust-1-101-trim-paths"
draft: false
---

如果你会把编译出来的二进制交给别人——发给用户、上传崩溃日志、往 crash 平台传 debuginfo——1.101 的 `trim-paths` 值得今天就开。如果你的程序从不离开自己的机器，只在内网服务里跑，先放着，它解决的不是你的问题。Rust 1.101.0 在 12 月 24 日发布，公告里排了十几项，日常最能用上的其实就这一行配置。

## 泄漏的不是路径好不好看

问题在于构建机的目录结构会跟着产物一起发出去。我拿 1.101.0 在 aarch64 上建了个空壳项目 `/tmp/tp-demo`，依赖一个路径包 `/tmp/tp-dep`，让后者 panic 一次。产物的报错原文是这样：

```text
thread 'main' panicked at /tmp/tp-dep/src/lib.rs:6:5:
```

用户收到这个二进制，报错里就带着你的用户名和家目录；CI 构建的则带着 runner 的工作目录。反过来，你在 `Cargo.toml` 的 release profile 里加一行：

```toml
[profile.release]
trim-paths = "object"
```

同一个 panic 变成 `at /cargo/deps/tp-dep-0.1.0/src/lib.rs:6:5`。我又用 `strings` 搜了 `/tmp/tp-demo` 和 `/tmp/tp-dep`，命中数从有到零。顺带说一句，本地如果还停在 1.100.0，Cargo 会直接报 `feature trim-paths is required`，提示这个特性没稳定，`rustup update stable` 到 1.101.0 就好了。

## 三个取值，release 用 object 就够

`trim-paths` 可选 `none`、`object`、`all`，默认是 `none`。区别不在“洗得干不干净”，而在洗哪一层的路径。

| 取值 | 处理哪里 | 留下的尾巴 |
|---|---|---|
| `object` | 可执行文件与库里的 panic 文案、调试信息、覆盖率路径 | rustc 元数据（`.rlib`/`.rmeta`）里仍是本机路径 |
| `all` | 再加上编译器诊断和元数据 | 诊断里的路径可能指向本地不存在的文件，编辑器跳转受影响 |

官方文档把 `object` 定位成“对本地开发影响较小”的选项，`all` 则留给需要 hermetic 构建的场景。如果你像我这次一样只发布可执行文件，`object` 已经够用；只有要把 `.rlib` 也做到逐字节可复现时，才轮得到 `all`。

## 它管不住的三个地方

最实在的一个坑在产物旁边。只要开着 debuginfo，Cargo 会在可执行文件旁写一个 `tp-demo.trim-paths.json` 之类的 unremap 文件。我打开看过，里面第一行就写着 `"workspace_root":"/tmp/tp-demo"`，还附带把 `/cargo/deps/tp-dep-0.1.0` 映射回 `/tmp/tp-dep` 的对照表。发布流程里只要有一句 `tar czf target/release`，你就只是把家目录从二进制搬进了隔壁的 JSON，泄漏原封不动。

第二个是 `env!` 这类手动塞进去的字符串。我在 `main` 里打印 `env!("CARGO_MANIFEST_DIR")`，无论 `object` 还是 `all`，运行时输出仍是 `/tmp/tp-demo`。路径重映射只管编译器自己生成的路径，不管你在编译期固化的常量。

第三个是调试成本。路径被换成 `/cargo/...` 之后，gdb 得靠 `set substitute-path`、lldb 得靠 `target.source-map` 按那个 JSON 还原源码位置，否则断点和步进会定位不到源文件。本地开发时开了它，看报错还得心算一遍真实路径。

## 谁不适合

二进制从不外发、也不做可复现构建的个人项目，不用开。开了没有收益，只是每次看 crash 日志多一步对照。另一类是靠 CI 产物里的 debuginfo 直接排障的团队，先把 unremap 文件的用法接进流程，再考虑打开，不然排查体验会倒退。

劝退点就一个：那个 sidecar JSON 让“开了就安全”的说法站不住，发布打包规则不跟着改，泄漏等于没修。如果你停在 1.100 或者升级 CI 没那么快，也可以先在 `RUSTFLAGS` 里塞 `--remap-path-prefix=$PWD=/build` 顶一阵——它全局生效，连诊断路径一起改，等 1.101 上了再换回 profile 设置。
