# Holo Pomodoro Web

这是给你的 ESP32 番茄钟配套的手机网页端。第一版不需要账号系统，不需要数据库依赖，直接用 Node.js 内置模块，把历史数据长期保存到本地 `data/pomodoro.json`。

## 功能

- ESP32 每完成一次专注，上传一条 session
- 长期保存所有历史记录
- 手机网页查看今日、本周、总时长
- 一周柱状图
- 30 天折线图
- 25 / 50 分钟模式比例饼图
- 最近专注历史
- 简单“时间温室”能量/植物成长系统
- 支持设备 token，防止别人随便上传

## 运行

安装 Node.js 18 或更新版本。

进入本项目目录后运行：

```bash
npm start
```

默认访问：

```text
http://localhost:3000
```

手机同一 Wi-Fi 下访问：

```text
http://你的电脑局域网IP:3000
```

比如：

```text
http://192.168.1.8:3000
```

## 设置设备 Token

默认 token 是：

```text
CHANGE_ME_DEVICE_TOKEN
```

你可以启动时设置：

macOS / Linux:

```bash
DEVICE_TOKEN=你的密钥 PORT=3000 npm start
```

Windows PowerShell:

```powershell
$env:DEVICE_TOKEN="你的密钥"; $env:PORT="3000"; npm start
```

ESP32 里的：

```cpp
const char* pomoDeviceToken = "CHANGE_ME_DEVICE_TOKEN";
```

要和网页服务器的 `DEVICE_TOKEN` 一致。

## ESP32 要改的 API 地址

如果你的电脑局域网 IP 是 `192.168.1.8`，ESP32 里改成：

```cpp
const char* pomoApiUrl = "http://192.168.1.8:3000/api/v1/sessions";
const char* pomoDeviceToken = "CHANGE_ME_DEVICE_TOKEN";
```

注意：手机热点或电脑 IP 变化后，这个地址也可能变化。后面正式部署到公网域名后，就可以改成固定 HTTPS 地址。

## API

### 上传专注记录

```http
POST /api/v1/sessions
Authorization: Bearer CHANGE_ME_DEVICE_TOKEN
Content-Type: application/json
```

请求体：

```json
{
  "deviceId": "holo-pomo-001",
  "eventId": "holo-pomo-001-1700000000-50-123456",
  "startedAt": 1700000000,
  "endedAt": 1700003000,
  "durationMinutes": 50,
  "mode": 50,
  "timezone": "Asia/Shanghai"
}
```

返回：

```json
{
  "ok": true,
  "duplicate": false
}
```

## 后面可以升级

- 换成 SQLite / PostgreSQL
- 部署到云服务器
- 加 PWA，像 App 一样添加到手机桌面
- 加植物图鉴和解锁动画
- 加离线补传状态展示
