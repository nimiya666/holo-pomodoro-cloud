# Holo Pomodoro Web 云端部署版

这一版支持两种存储：

1. 本地运行时，如果没有配置 Supabase，会继续保存到 `data/pomodoro.json`。
2. 云端部署时，配置 `SUPABASE_URL` 和 `SUPABASE_SERVICE_ROLE_KEY` 后，会把所有番茄记录保存到 Supabase Postgres。

## 为什么要用 Supabase

Render / Vercel / Railway 这类平台上的应用容器可能会重启、重建或换机器。如果只把记录写在服务器文件里，长期保存不稳。Supabase 是独立数据库，网页服务重启也不会丢历史记录。

## 第一步：创建 Supabase 数据库

1. 打开 Supabase，创建一个新项目。
2. 进入 SQL Editor。
3. 打开本项目的 `supabase_schema.sql`。
4. 全部复制进去运行。

## 第二步：拿 Supabase 环境变量

在 Supabase 项目里找到：

- Project URL -> 填到 `SUPABASE_URL`
- service_role secret key -> 填到 `SUPABASE_SERVICE_ROLE_KEY`

注意：service_role 只能放在 Render 的环境变量里，不要写进前端网页，也不要公开。

## 第三步：部署到 Render

1. 把这个文件夹上传到 GitHub 仓库。
2. 打开 Render Dashboard。
3. New -> Web Service。
4. 选择你的 GitHub 仓库。
5. 设置：
   - Build Command: `npm install`
   - Start Command: `node server.js`
   - Health Check Path: `/health`
6. 添加环境变量：
   - `DEVICE_TOKEN`: 你自己设置的一串密钥，例如 `holo-pomo-2026-xxxxx`
   - `SUPABASE_URL`: Supabase 项目 URL
   - `SUPABASE_SERVICE_ROLE_KEY`: Supabase service_role key
7. 部署完成后，你会得到类似：

```text
https://holo-pomodoro-web.onrender.com
```

## 第四步：修改 ESP32

把 ESP32 里的上传地址改成：

```cpp
const char* pomoApiUrl = "https://你的Render域名/api/v1/sessions";
const char* pomoDeviceToken = "你在Render里设置的DEVICE_TOKEN";
```

然后重新烧录。

## 第五步：测试

浏览器打开：

```text
https://你的Render域名/health
```

看到类似下面这样就说明服务器和数据库连通：

```json
{"ok":true,"sessions":0,"storage":"supabase"}
```

再打开：

```text
https://你的Render域名
```

就是手机端网页。

## 注意

- 云端 HTTPS 地址可以给 ESP32 使用；你的 `PomodoroSync.cpp` 里如果使用 `WiFiClientSecure.setInsecure()`，就能直接访问 Render 的 HTTPS。
- 如果你只用本地电脑运行，则应使用 `http://电脑局域网IP:3000/api/v1/sessions`，不是 `https://`。
- 没配置 Supabase 时也能运行，但云端长期保存不推荐只靠本地文件。
