# agh-connect-workbuddy

在 AGH Harness 工作台上只读查看 WorkBuddy 的信息。

## 这是什么

本包给 AGH Harness 工作台提供四个只读工具，数据来自本机已经登录的 WorkBuddy 账号，国内版与国际版都支持。

- `workbuddy_models`：上游模型目录，连同每个模型计费时用的积分倍率。价格问题因此由桌面端自己读的那份文档来回答。
- `workbuddy_model_load`：模型当前的繁忙度，用的是上游自己的档位。这个数据只有国内网关提供，国际网关对该路径返回 404。
- `workbuddy_credits`：上游为当前账号返回的积分字段。
- `workbuddy_checkin_status`：今天的每日签到是否已经领取。

每次调用都是读取。本包不会替你签到、不会切换账号，也不会改动目录。

## 安装

```
agh package add agh-connect-workbuddy
```

装好之后按下一节填好访问令牌，再开一个新会话。

## 获取 API Key / 登录

凭据就是本机 WorkBuddy 账号的访问令牌。先用 WorkBuddy 桌面端登录；该令牌由桌面端保存在自己的本地凭据存储里。从那里取出令牌，或者在桌面端自己的开发者工具里看一条它自己发出的请求，然后把令牌放进工作台运行所在的环境：

```
export WORKBUDDY_TOKEN=<你的访问令牌>
```

令牌在每次调用时从环境变量读取，不会写入磁盘，也不会出现在工具返回的文字里。令牌过期后重新登录桌面端并更新这个变量即可：过期的令牌会得到 HTTP 401。

## 配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `WORKBUDDY_TOKEN` | 无 | 已登录 WorkBuddy 账号的访问令牌，每个工具都需要它。 |
| `WORKBUDDY_CN_BASE` | `https://copilot.tencent.com` | 国内版网关主机，供会重置默认域名名的网络使用。只接受 `copilot.tencent.com`、`tencentbuddy.com`、`workbuddy.cn`、`codebuddy.cn` 下的主机。 |
| `WORKBUDDY_TIMEOUT_MS` | `15000` | 单次请求超时，单位毫秒。 |

## 使用

直接用日常说法提问即可，例如：

- 「WorkBuddy 现在有哪些模型，各自多少倍率？」会调用 `workbuddy_models`，逐个列出模型与积分倍率。
- 「看下这几个模型的繁忙度」会带着你给的模型 id 调用 `workbuddy_model_load`。上游一次最多接 50 个 id，更多的会自动分批。
- 「我的积分还剩多少？」会调用 `workbuddy_credits`，打印上游自己返回的字段。
- 「今天签到领了吗？」会调用 `workbuddy_checkin_status`。

第一个、第三个、第四个工具把 `region` 设成 `global`，读的就是国际版账号而不是国内版。

## 权限与安全

- **只读。** 这里没有工具会发聊天补全、不会领签到奖励、不会改账号，也不会写文件。
- **凭据处理。** 访问令牌从环境变量读取，放在 `Authorization` 头里发出，绝不会出现在工具返回的文字中；打印摘要时，名字看起来像令牌、密码或 Cookie 的字段会被过滤掉。
- **主机白名单。** `WORKBUDDY_CN_BASE` 只接受国内版品牌域名下的主机。这个值会带上访问令牌，所以放开成任意 URL 等于让能改这项设置的人把有效令牌转到自己机器上。
- **出网流量。** 只有上面列出的 WorkBuddy 主机上的 HTTPS 请求。本机文件不会被扫描或上传。

## 故障排查

| 现象 | 含义 | 处理 |
| --- | --- | --- |
| 提示「还没有配置访问令牌」 | 工作台进程里 `WORKBUDDY_TOKEN` 是空的 | 填好令牌后开一个新会话 |
| 返回 HTTP 401 或 403 | 令牌过期或被撤销 | 重新用桌面端登录，更新 `WORKBUDDY_TOKEN` |
| 国内网关连接被重置或超时 | 企业网络重置了默认主机名 | 用 `WORKBUDDY_CN_BASE` 换一个受支持的主机，例如 `https://wb.tencentbuddy.com` |
| 繁忙度工具返回 HTTP 404 | 这个路径被问了国际网关 | 繁忙度只在受支持的国内网关上查询；国际网关不提供这个数据 |
| 调用成功但模型列表是空的 | 上游文档里没有可识别的模型数组 | 看工具打印的上游原文，与桌面端显示的内容对照 |
