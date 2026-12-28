---
title: "把分词和视觉编码从 prefill 里拆出去：TEPD 分离与 KV 路由的账"
date: 2026-12-28T19:02:00+08:00
summary: "拆 Cloudflare 的 TEPD 分离架构：分词、视觉编码、prefill、decode 各自扩容，KV 路由按页哈希命中。"
tags: ["vLLM", "KV Cache", "推理架构"]
categories: 折腾笔记
author: "甲拉古日"
slug: "tepd-disaggregation-kv-routing"
draft: false
---

99.36% 的提示 token 复用了缓存，编码器调用还是比对面多 5 倍——1,485 张图对 278 张。这是 Cloudflare 给开放权重多模态模型做 TEPD 分离时，在并排对比里量出来的一个数。

PD 分离把 prefill 和 decode 拆开了，但完整流水线在 prefill 之前还有两截：CPU 上的分词，GPU 上的视觉编码。这两截继续和 prefill 挤在一个 pod 里，GPU 就得空等分词，显存还得给一个大多时间闲置的编码器留一块固定额度。

## 分词到底卡在哪一段？

卡在 CPU 和排队，不在 GPU。原文给的基准是 64K token 的提示，两个渲染器副本和本地分词打平，都是每秒 104 个请求，等渲染器的 p95 不到 1 毫秒——这时候排队还没起来。

往上加压，吞吐从 1 个副本的 525 万输入 token/秒涨到 6 个副本的 2913 万，几乎线性。拐点出现在百万 token 级别的提示上：p50 首 token 从本地分词的 1.01 秒涨到 1.43 秒。

同组的另一个数更值得琢磨：单个渲染器给一段百万 token 的提示分词平均 10 毫秒，把 token ID 转成 JSON 平均 73 毫秒。我在自己这台机器上拿 Python 复现了一下这个量级：

```python
import json, random, struct, time

N = 1_000_000
tokens = [random.randrange(100_000) for _ in range(N)]

t0 = time.perf_counter(); s = json.dumps(tokens, separators=(",", ":")); t1 = time.perf_counter()
buf = struct.pack(f"<{N}I", *tokens); t2 = time.perf_counter()
print(f"JSON {t1-t0:.3f}s {len(s)/2**20:.2f}MiB | bin {t2-t1:.3f}s {len(buf)/2**20:.2f}MiB")
```

这台 arm64 上 JSON 是 77 毫秒、5.62 MiB，uint32 二进制 27 毫秒、3.81 MiB。跟原文那个 73 毫秒不是一个数，量级对得上——说明百万 token 的 JSON 编码本身就是几十毫秒的固定开销，躲不开，只能换序列化格式。

## 图片占多少 token，为什么不开图就能算？

DeepSeek-V4.1-Flash-1214 的视觉特征网格只由图片尺寸决定，不看内容。原文给的样本是 1024×768 → 19×25 网格 → 496 个 token 位置，含行分隔符和边界标记。

我拿这个样本反推了位置账：

```python
def positions(rows, cols):
    return rows * cols + rows + 2, rows * cols, rows, 2

total, feat, seps, bounds = positions(19, 25)
print(f"特征 {feat} + 行分隔 {seps} + 边界 {bounds} = {total}")
assert total == 496

for r, c in [(19, 25), (38, 50), (57, 75), (76, 100)]:
    t, f, s, b = positions(r, c)
    print(f"{r:2d}x{c:<3d} 合计 {t:6d}  固定开销 {(s+b)/t:6.2%}")
```

网格 19×25 时特征 475、行分隔 19、边界 2，加起来正好 496。固定开销占 4.23%，网格放大到 76×100 时掉到 1.02%。

这条性质是整套路由的前提。负载均衡器里复刻了尺寸算法，只读文件头就能算出每张图的网格，不用解像素、不用调编码器，分词和 KV 命中判断就能在编码之前完成。

## KV 缓存分三层，路由要找的是最长已缓存前缀

页是固定大小的块，哈希链式依赖前一页。我用玩具版验证了这条性质——改首页一个 token，后面全失效；追加几个 token，前面的页全部命中：

```python
import hashlib, random

PAGE = 128
rng = random.Random(7)
prefix = [rng.randrange(100_000) for _ in range(PAGE * 8)]

def page_hashes(tokens):
    h, out = b"", []
    for i in range(0, len(tokens) - PAGE + 1, PAGE):
        h = hashlib.sha256(h + bytes(str(tokens[i:i+PAGE]), "utf8")).digest()
        out.append(h.hex()[:8])
    return out

base = page_hashes(prefix)
same = sum(a == b for a, b in zip(base, page_hashes(prefix + [1,2,3,4])))
still = sum(a == b for a, b in zip(base, page_hashes(prefix[:10] + [99999] + prefix[11:])))
print(f"追加 4 个 token 后仍命中: {same}/8, 改第 1 页 1 个 token 后: {still}/8")
```

跑出来是 `8/8` 和 `0/8`。这就是「会话亲和请求头」能被去掉的原因：请求该去哪儿，取决于页哈希算出来的最长前缀在哪张 GPU 上。

三层缓存的账是这样：L1/L2 在各 prefill pod 的显存和主机内存里，命中要路由到那个 pod；L3 是 Mooncake 分布式缓存，任何 pod 都能读，但要过网络。

原文有个数我一开始读快了：Mooncake 读取中位数只要 8 毫秒，但需要读 Mooncake 的请求从到达到被调度的中位时间是 486 毫秒，本地命中只要 11 毫秒，差在它要等四到五个 prefill 调度步。

KV Lookup 在召回上付出的内存代价也算得出来。745M 个 Mooncake 键、64 位哈希、约 10 GiB 内存：

```python
keys = 745_000_000
raw_gib = keys * 8 / 2**30
print(f"纯哈希 {raw_gib:.2f} GiB，剩 {10 - raw_gib:.2f} GiB")
print(f"每键可用索引开销 {(10 * 2**30 - keys * 8) / keys:.1f} B")
```

纯哈希 5.55 GiB，剩 4.45 GiB，折合每个键 6.4 字节给索引结构——倒推出来的紧凑程度基本锁死了数据结构选型，排序数组加一点压缩索引差不多就这个量级。

## 跳过已缓存前缀覆盖的图片，编码器能省多少？

跳过编码不是 free：L3 缓存是最终一致的，判定跳过之后那页可能已经被淘汰。原文的处理是 prefill pod 发现缺嵌入就快速失败，负载均衡器拿更新的缓存视图重试。

效果在并排对比里：并发 32 时 TEPD 编码了 278 张图，PD 编码了 1,485 张，减少 81%。GPU 缓存命中率从 58.2% 提到 87.3%，需要从 Mooncake 取的比例从 33.2% 降到 5.0%。生产切流之后，p95 TTFT 从 10.31 秒降到 4.96 秒，每秒提示 token 多了 24.2%，prefill 队列等待 p99 从 4.43 秒降到 2.20 秒。

每条 prefill GPU 预留 4 GiB 放视觉嵌入，因为嵌入可能比调度先到。这块缓冲能装下多少张图，原文没给 hidden dim，只能分档算：

```python
BUF = 4 * 2**30
for d in (2048, 4096, 8192):
    per = 496 * d * 2
    print(f"hidden_dim {d}: {per/2**20:6.2f} MiB/图, 可缓冲 {BUF // per} 张")
```

2048 维能放 2114 张，8192 维只放 528 张。一个请求在等最后一张图时超时，已到达的嵌入会留在缓冲里——原文说这是 vLLM 的 Mooncake EC 连接器里的一个泄漏，他们提了上游修复。

## 我没复现出来的那部分

这套架构里有两块我本地验不了：一是「感知 KV 缓存的路由」对 vLLM 内部时间估算的那几个因子，需要真实的显存和调度器状态；二是编码器直接写入 prefill GPU 显存的路径，靠的是 RDMA 和 vLLM 的 EC 连接器，单机模拟出来的数字没有说服力。上面所有数字只有两个是我自己跑出来的（JSON 序列化的毫秒数、页哈希的 `8/8` 与 `0/8`），其余都直接引自 Cloudflare 的原文。

对我这种只有一张卡的环境，能先改的是分词这一步：把 `json.dumps` 换成 `struct.pack`，单次百万 token 少 50 毫秒。

这套分离的思路和之前拆 [NVFP4 KV Cache 与推理内存墙]({{< relref "blog/nvfp4-kv-cache-memory-wall/index.md" >}}) 时的结论能对上：省显存只能省出空间，能不能省出网络传输取决于路由找没找到命中。下一步想试的是把 KV Lookup 那套事件订阅跑起来，看单机上 ZeroMQ 事件流和 64 位哈希的索引能不能撑住 745M 键的内存预算。
