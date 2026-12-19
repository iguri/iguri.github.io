---
title: "crates.io 要分页了：我拿 serde 的 317 个版本试了迁移命令"
date: 2026-12-19T18:50:00+08:00
summary: "实测 crates.io 版本分页迁移：include 参数、next_page 拼接与稀疏索引用法。"
tags: ["crates.io", "Rust", "API"]
categories: 折腾笔记
author: "甲拉古日"
slug: "crates-io-version-list-pagination"
draft: false
---

```bash
$ curl -sS -H 'User-Agent: blog-audit/1.0' \
    'https://crates.io/api/v1/crates/serde' -o serde.json \
    -w 'HTTP %{http_code} bytes=%{size_download}\n'
HTTP 200 bytes=442944
$ python3 -c "import json; d=json.load(open('serde.json')); print(len(d['versions']), len(d['keywords']), len(d['categories']))"
317 3 3
```

这不是接口坏了，是 crates.io 改了默认响应的形状。Rust 官方博客在 2026-12-18 公告：2027-02-01 起，`GET /api/v1/crates/{name}` 默认不再返回 `versions`、`keywords`、`categories`，`GET /api/v1/crates/{name}/versions` 也强制分页，默认每页 10 条。上面这份 442 KB 输出，是我在 2026-12-19 用旧行为量出来的，不是公告后的结果。

## 那 442 KB 里装的都是什么

结论一句话：大头是每个版本的 feature 清单，默认请求里多数客户端根本用不到。我把 `include` 改成 `downloads` 再量一次：

```bash
$ sleep 1
$ curl -sS -H 'User-Agent: blog-audit/1.0' \
    'https://crates.io/api/v1/crates/serde?include=downloads' \
    -o serde-downloads.json -w 'HTTP %{http_code} bytes=%{size_download}\n'
HTTP 200 bytes=966
$ python3 -c "import json; d=json.load(open('serde-downloads.json')); print(d['versions'], d['keywords'], d['categories'])"
None None None
```

同一个 crate，响应从 442944 字节降到 966 字节，`versions` 这些键还在，值变成 `null`。公告说 2027-02-01 之后默认响应就与这份 `?include=downloads` 相同，`max_version`、`default_version` 这些基础字段不变。客户端要是写了 `len(d["versions"])`，届时会直接吃 `TypeError`；今天用 `include=downloads` 就能提前复现。

| 请求（2026-12-19 实测） | 响应 | 2027-02-01 起默认行为 |
|---|---|---|
| `/api/v1/crates/serde` | 442944 字节，317 个版本 | 与今天 `?include=downloads` 相同 |
| `/api/v1/crates/serde/versions` | 438977 字节，317 个版本 | 每页 10 条，最大 100 条 |
| `/api/v1/crates/serde/versions?per_page=2` | 3830 字节，2 个版本 | 不变 |

边界也记下来：`?include=keywords`、`?include=categories`、`?include=default_version` 继续可用；`?include=versions` 和 `?include=full` 会返回 400 并指向 `/versions`。官方理由是这条接口每周约 6200 万次请求，部分 crate 完整响应已有几 MB，基础元数据只有约 1 kB。`cargo` 不使用这些接口，不受影响。

## next_page 拼到完整 URL 后面为什么 400

结论一句话：`meta.next_page` 只是一个查询串，必须拼回端点路径，不能拼到当前完整 URL 后面。先看 `per_page=2` 的真实返回：

```bash
$ sleep 1
$ curl -sS -H 'User-Agent: blog-audit/1.0' \
    'https://crates.io/api/v1/crates/serde/versions?per_page=2' -o serde-v.json
$ python3 -c "import json; d=json.load(open('serde-v.json')); print(len(d['versions']), d['meta']['total'], d['meta']['next_page'])"
2 317 ?per_page=2&seek=WyIxLjAuMjI5IiwyODE3MTg1XQ
```

真实响应共 3830 字节，`meta.next_page` 只给了查询串。我原以为把当前 URL 和它直接相加就能翻页，结果服务端返回：

```bash
$ curl -sS -H 'User-Agent: blog-audit/1.0' \
  'https://crates.io/api/v1/crates/serde/versions?per_page=2&seek=WyIxLjAuMjI5IiwyODE3MTg1XQ?per_page=2&seek=WyIxLjAuMjI3IiwxNzQ2MTEyXQ'
{"errors":[{"detail":"Failed to deserialize query string: duplicate field `seek`"}]}
HTTP 400
```

正确做法是保留端点路径，只替换查询串，或者用 `urljoin`。我实际跑通的循环长这样：

```python
import json, time, urllib.request

BASE = "https://crates.io/api/v1/crates/serde/versions"
HEAD = {"User-Agent": "blog-audit/1.0 (local migration test)"}
url = BASE + "?per_page=2"
seen = []

for page in range(2):
    req = urllib.request.Request(url, headers=HEAD)
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.load(resp)
    seen += [v["num"] for v in data["versions"]]
    print(f"page {page + 1}: {len(data['versions'])} versions, next_page={data['meta']['next_page']}")
    nxt = data["meta"]["next_page"]
    if not nxt:
        break
    url = BASE + nxt          # 查询串只拼回 BASE
    time.sleep(1)             # 官方数据访问策略：1 req/s

print("seen:", seen)
```

跑出来两页各 2 条，`seen` 是 `['1.0.230', '1.0.229', '1.0.228', '1.0.227']`。

注意两点。`next_page` 只给查询串，文档里也明确说不是完整 URL。每页都是独立请求，官方要求每秒最多 1 次；`per_page` 开到上限 100 也别忘了 `sleep(1)`。公告后的默认 10 条我今天还复现不了，能验证的是客户端跟随 `next_page` 的分页逻辑现在就能跑通。

## 只要版本清单，稀疏索引是不是更省事

结论一句话：只取版本、依赖、features、checksum、yanked 状态，直接用稀疏索引；要下载量、许可证、描述，再回 API。索引文件的实际大小和行数：

```bash
$ curl -sS 'https://index.crates.io/se/rd/serde' \
    -o serde-index.jsonl -w 'HTTP %{http_code} bytes=%{size_download}\n'
HTTP 200 bytes=165482
$ wc -l serde-index.jsonl
317 serde-index.jsonl
$ head -n 1 serde-index.jsonl
{"name":"serde","vers":"0.0.0","deps":[],"cksum":"d1bb2d9926b9bd18e51fc8edd663e311ff3b1fb96c9d4689854f8686f7c6c216","features":{},"yanked":false,"pubtime":"2014-12-05T20:20:39Z"}
```

317 行对 317 个版本，单文件 165482 字节，没有 rate limit，`cargo` 自己也读它。代价是索引里没有下载量、许可证和描述，这些字段仍得走 API。公告建议先看稀疏索引，缺什么再补接口；我倾向的拆分是版本和依赖走索引，展示信息单独取。

## 迁移前先在本机确认哪三件事

第一件，检查默认解析有没有直接假设 `versions` 非空。今天就能用 `?include=downloads` 模拟公告后的默认响应，把 `None` 路径跑一遍。第二件，确实要 `keywords` 和 `categories` 就显式请求：

```bash
$ sleep 1
$ curl -sS -H 'User-Agent: blog-audit/1.0' \
    'https://crates.io/api/v1/crates/serde?include=keywords,categories' \
    -o serde-kc.json -w 'HTTP %{http_code} bytes=%{size_download}\n'
HTTP 200 bytes=1955
$ python3 -c "import json; d=json.load(open('serde-kc.json')); print(len(d['keywords']), len(d['categories']), d['versions'])"
3 3 None
```

这份响应已经能提前用上：1955 字节，3 个关键词、3 个分类，`versions` 仍是 `null`。第三件，找出所有调用 crates.io API 的位置，确认版本列表是否逐页拉取：

`grep -rn '/api/v1/crates/' . | head -20`

这条命令在当前目录返回空，因为这次只是手工验证；搜出调用点后，把翻页、`None` 字段和限速一起改掉。

下次要试的是把 `per_page` 从 2 改成 100，完整拉完 serde 的 317 个版本，记录四页请求的耗时以及会不会触发 429；再留一条 2027-02-02 的 `curl`，确认默认响应真的只剩基础字段。
