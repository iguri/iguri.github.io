---
title: "Rust 1.100 里最该开的一行配置：让新依赖先在门外站几天"
date: 2026-11-25T18:10:00+08:00
summary: "Cargo 1.100 的 min-publish-age 实测：能拦住当天发布的新版本，但覆盖不是永久的，cargo install 也管不到。"
tags: ["Rust", "Cargo", "供应链安全"]
categories: 分享安利
author: "甲拉古日"
slug: "cargo-min-publish-age-cooldown"
draft: true
---

如果你手上是跑生产、依赖树几十上百个 crate 的 Rust 项目，这个开关今天就该开。如果你只是拿 Rust 写小工具，升级失败了重装一遍就完事，那先放着——它带来的麻烦不比省下的少。Rust 1.100.0 在 11 月 12 日发布，公告里排了七八项，本以为最会改变工作流的是 `!` 类型，结果真正影响日常的是最不起眼的一行：`global-min-publish-age`，社区叫依赖冷却。

## 它做的事只有一件

我装了 1.100.0 的 stable（aarch64），拿一个新项目试：加一个当天夜里刚发版的依赖，再在 `.cargo/config.toml` 里写两行。

```toml
[registry]
global-min-publish-age = "14 days"
```

`cargo update` 直接报错，原文是 `version 4.6.10 is too new (published 13 hours ago, minimum age 14 days)`，后面还提示把需求降级。也就是说，冷却期内的版本不是被跳过，而是被当成不存在；只有需求本身能接受更老的版本，解析才会成功。把需求放宽到 `4.6.7` 后，一次 update 连降四个包，逐条写着 `available: v4.6.10, published 13 hours ago`。

离发布十三小时的版本，阈值一点都不给面子。它解决的不是「依赖会不会有漏洞」，而是「一个恶意版本能活多久」——投毒包被发现、被 yank、进 advisory 通常是几小时到几天的事，冷却让你别在这段时间里第一个试。[RFC 3923](https://rust-lang.github.io/rfcs/3923-cargo-min-publish-age.html) 写得很直白：降低概率，不是解决方案。

## 真正省时间的不是安全，是排障

难查的依赖事故多半长这样：编译过、测试过，跑起来才在某个初始化路径上炸，问题出在第三层间接依赖的次版本上，而那次 update 你一共动了几十个包，没人会先怀疑到它头上。

冷却把这个排查动作前移了。每次 update 拿到的是「至少存在了十四天」的版本，出问题的概率没归零，但时间点被挪到了社区踩过一遍之后。对一个人维护的项目，顺序差别很大：出错时你面对的是别人已经报过的 issue，而不是自己当第一个报错的。

顺带说，配合 1.100 新出的 unused dependency 警告能清掉一批僵尸依赖。我把 `[lints.cargo]` 里的 `unused_dependencies` 设成 `deny`，`cargo check` 就直接失败退出。名单越短，要照看的东西越少。

## 覆盖是临时的，这一点最容易忽略

原文给了逃生门：`CARGO_RESOLVER_INCOMPATIBLE_PUBLISH_AGE=allow cargo update clap --precise 4.6.10`。我照着跑通了，`Cargo.lock` 里确实记上 4.6.10，之后普通 `cargo build` 也不会把它踢回去。坑在下一步：**不带这个环境变量的 `cargo update` 会把它降回去**，输出里明写着 `Downgrading clap v4.6.10 -> v4.6.7`。

意思是「我要那个新版本」这个意图没有地方持久化。你替某个包破例一次，下次例行升级就白做了。要么 CI 里固定带上环境变量，要么把破例记进提交信息。

另两条限制藏在文档角落：`cargo install` 完全不受这个配置影响；索引里没有 `pubtime` 的版本永远不会被拦，私有 registry 没记发布时间，这个开关等于没开。

| 手段 | 拦的是什么 | 漏什么 |
|---|---|---|
| `min-publish-age` | 发布后 N 天内的一切版本 | 发布很久才被投毒的包、`cargo install` |
| `cargo-deny` / `cargo-audit` | 已进 advisory 库的漏洞 | 还没人报的新问题 |
| `cargo-vet` | 审过的版本与审计记录 | 维护成本高，个人项目跑不动 |

三者不是替代关系，是三个时间点：冷却管「刚发出来」，advisory 管「已经出事」，vet 管「谁能证明这版没问题」。个人项目按这个顺序加，到第二步一般就够了。

## 谁不适合

我不建议所有人都直接开 14 天。如果你正要吃某个刚发布的安全修复，或者项目的依赖半年没动、一开冷却整棵树卡在旧版本上，第一周会很烦。这种情况我建议先用单次的 `--precise` 加环境变量把需要的版本推进去，等窗口过去再让 Cargo 自己重解析，别一上来就开全局。

还有一类更该先别开：你在做跟最新 API 强绑定的库，要第一时间测刚稳定的特性。1.100 里 `!` 类型终于稳定了（等了十年，五次尝试都告吹），`DropGuard`、`conjure_zst`、`Allocator` 也都是新东西，想用上就得绕过冷却——这时候它是阻力。

劝退点就一个：它管不到你自己的依赖链之外。上游某个库自己锁了旧版依赖，你的冷却窗再长也没用。之前拆 [NIKKE 启动器 CDN 投毒]({{< relref "blog/nikke-launcher-cdn-supply-chain/index.md" >}})那件事时我就想过，攻击面往上游走一层，下游能做的只剩「晚一点」和「查得细一点」。冷却属于前者，后者是 `cargo-deny` 加 CI 里那条 advisory 检查。
