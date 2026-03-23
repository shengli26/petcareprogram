# 猫咪日常体检与数据分析网页端

基于你的 PRD 实现的前后端 MVP：
- 后端：原生 Node.js HTTP API（无第三方依赖）
- 存储：本地 `backend/db.json`
- 前端：原生 HTML/CSS/JS + Chart.js

## 已实现功能
- 猫咪档案管理：新增、列表、多猫切换
- 体检数据录入：基础体征、饮食排泄、实验室指标、行为记录
- 规则判断：年龄阶段参考值、品种提醒、异常值标记
- 数据分析：按时间范围查看趋势，异常趋势预警
- 健康报告：自动生成月度解读，支持浏览器打印导出 PDF

## 启动方式
1. 安装 Node.js（建议 18+）
2. 在项目根目录执行：

```bash
node backend/server.js
```

3. 浏览器访问：

```text
http://localhost:3000
```

## 目录
- `backend/server.js`：后端 API 与规则逻辑
- `backend/db.json`：本地数据文件
- `frontend/index.html`：页面结构
- `frontend/styles.css`：MUJI 风格样式
- `frontend/app.js`：前端交互与图表逻辑

## 备注
- 本系统中的健康建议仅供参考，不替代兽医诊断。
