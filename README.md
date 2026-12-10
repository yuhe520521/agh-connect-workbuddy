# agh-connect-workbuddy

Read-only WorkBuddy information for the AGH Harness workbench.

## What this is

This package gives the AGH Harness workbench four read-only tools backed by the WorkBuddy account that is already signed in on this machine. The CN app and the international app are both supported.

- `workbuddy_models` — the upstream model catalog together with the credit multiplier each model is charged at, so a price question is answered by the same document the desktop app itself reads.
- `workbuddy_model_load` — how busy each model is right now, in the upstream's own levels. Only the CN gateway publishes this data; the international gateway answers that path with HTTP 404.
- `workbuddy_credits` — the credit fields the upstream returns for the signed-in account.
- `workbuddy_checkin_status` — whether today's daily check-in has already been claimed.

Every call is a read. The package never claims a reward, never switches accounts, and never edits a catalog.

## Installation

```
agh package add agh-connect-workbuddy
```

Then provide the access token described in the next section and start a new session.

## Getting an API Key / Signing in

The credential is the access token of the WorkBuddy account you are already signed in with on this machine. Sign in with the WorkBuddy desktop app first; the app keeps that token in its own local credential store. Take it from there, or from a request the app itself makes in its own developer tools, and export it in the environment the workbench runs in:

```
export WORKBUDDY_TOKEN=<your access token>
```

The token is read from the environment on every call and is never written to disk or echoed into a tool result. When it expires, sign in again and update the variable: an expired token answers HTTP 401.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `WORKBUDDY_TOKEN` | none | Access token of the signed-in WorkBuddy account. Every tool needs it. |
| `WORKBUDDY_CN_BASE` | `https://copilot.tencent.com` | Gateway host for the CN region, for networks that reset the default name. Only hosts under `copilot.tencent.com`, `tencentbuddy.com`, `workbuddy.cn` and `codebuddy.cn` are accepted. |
| `WORKBUDDY_TIMEOUT_MS` | `15000` | Per-request timeout in milliseconds. |

## Usage

Ask the workbench in plain language, for example:

- “WorkBuddy 现在有哪些模型，各自多少倍率？” — calls `workbuddy_models` and lists each model with its multiplier.
- “看下这几个模型的繁忙度” — calls `workbuddy_model_load` with the model ids you name. Up to 50 ids per upstream call; larger lists are split automatically.
- “我的积分还剩多少？” — calls `workbuddy_credits` and prints the upstream's own fields.
- “今天签到领了吗？” — calls `workbuddy_checkin_status`.

Set `region` to `global` on the first, third and fourth tools to read the international account instead of the CN one.

## Permissions and safety

- **Reads only.** No tool here sends a chat completion, claims a check-in, changes an account, or writes a file.
- **Credential handling.** The access token is taken from the environment, carried in the `Authorization` header, and never returned in a tool result. Fields whose names look like tokens, passwords or cookies are filtered out of the printed summaries.
- **Host allowlist.** `WORKBUDDY_CN_BASE` accepts only hosts under the CN product's own brands. That value carries the bearer token, so a free-form URL would let anyone who can edit the setting redirect a live token to a host they run.
- **Outbound traffic.** Only HTTPS requests to the WorkBuddy hosts named above. Nothing on this machine is scanned or uploaded.

## Troubleshooting

| Symptom | What it means | What to do |
| --- | --- | --- |
| “还没有配置访问令牌” | `WORKBUDDY_TOKEN` is empty in the workbench process | Export the token, then start a new session |
| HTTP 401 or 403 | The token expired or was revoked | Sign in with the desktop app again and update `WORKBUDDY_TOKEN` |
| Connection reset or timeout on the CN gateway | A corporate network reset the default host name | Set `WORKBUDDY_CN_BASE` to another accepted host, for example `https://wb.tencentbuddy.com` |
| HTTP 404 on the load tool | The path was asked of the international gateway | Use the load tool with the CN region; the international gateway does not publish load |
| The model list is empty although the call succeeded | The upstream document did not contain a recognizable model array | Read the raw upstream text the tool prints and compare it with what the desktop app shows |
