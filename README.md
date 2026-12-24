# dsh-skills-manage

**中文** · [English](README.en.md)

在 DeepSeek Harness（dsh）的「设置 → Skill管理器」集中管理本机已安装的 Skills，可选在左侧栏放一个快捷入口。插件自动扫描默认技能目录和自定义存储目录，DSH 监听文件变化并自动刷新会话技能目录。

![技能清单](assets/screenshot-1.jpg)
![导入技能目录](assets/screenshot-2.jpg)
![新建技能](assets/screenshot-3.png)

## 功能

- 合并列出所有已安装技能，显示来源目录、提供者、真实文件路径和当前启停状态。
- 新建、编辑、启用、停用、删除技能。
- 把完整技能目录拖进导入窗口，或用目录选择器挑一个，连同资源文件一起导入。
- 为新建技能设置自定义存储目录。
- 在左侧栏显示或隐藏 Skill管理器快捷入口。

### 能看到什么

页面把三类来源合并成一份清单：

- **磁盘扫描**：按官方文件系统提供者的顺序扫描项目 `.dsh/skills`、项目 `.agents/skills`、自定义存储目录、用户技能目录（`~/.dsh/skills`）、共享 agents 目录（`~/.agents/skills`），以及设置了 `DSH_BUNDLED_SKILL_DIR` 时的内置目录。
- **技能注册表**：扫描不到的条目（例如插件随包提供的技能、运行时注册的技能）从 `ctx.skills` 目录补齐。

直接扫描磁盘是有意的：官方文件系统提供者通常挂在 agent 预设里，只读宿主的注册表会漏掉你自己安装的技能。

每个技能显示名称、描述、来源目录、实际文件路径，以及当前是否启用。**扫描的目录**折叠区列出最近一次扫描的确切路径，便于核对。

## 兼容性

| 项目 | 要求 |
| --- | --- |
| DeepSeek Harness | `>=0.2.2-rc.1 <0.3.0 \|\| ^0.3.0-rc.2 \|\| ^0.4.0-alpha.1` |
| 运行界面 | Web 与 Desktop（桌面版） |
| Node.js | `>=22`（仅随 DSH 运行，无需单独安装） |

### 能做什么

| 操作 | 行为 |
|---|---|
| 新建技能 | 在存储目录中创建 `<名称>/SKILL.md`，含 `name`、`description`、可选的 `whenToUse` 和正文 |
| 导入技能 | 拖入技能目录，或点击「浏览目录」选择；递归上传 `SKILL.md` 与资源文件，校验后写入存储目录 |
| 编辑 | 改写描述、适用时机和正文；名称不可改 |
| 启用 / 停用 | 改写 `SKILL.md` 的两个 invocation 字段 |
| 删除 | 移除整个技能目录（或扁平 `<名称>.md` 文件） |
| 详情 | 查看 frontmatter 与正文原文 |

### 启停的确切含义

停用会写入：

```yaml
disable-model-invocation: true
user-invocable: false
```

启用则删除这两个键，让提供者的默认值（允许）重新生效。这与官方技能文件规格一致——被停用的技能既不出现在后续模型目录里，也不能通过模型工具或手动 `/skill` 调用加载到后续上下文中。停用不会追溯删除本次会话历史中已有的目录或正文，但 DSH 下一次目录更新会明确替换旧目录，使其不再可用。

### 目录导入的限制

导入目录的根目录必须包含 `SKILL.md`，其中声明有效的 `name` 和 `description`。隐藏文件、`..` 路径和绝对路径会被拒绝。一次最多导入 200 个文件，单文件不超过 2 MiB，合计不超过 10 MiB；写入失败会清理本次新建的目录。

### 只读技能

位于打包目录（路径含 `app.asar`）的技能只显示、不可修改，编辑和删除按钮会禁用。

## 安装

### 从 DSH 图形界面

1. 打开侧栏的 **插件** 页。
2. 点击 **添加插件**。
3. 填入以下任一来源：
   - npm 包：`@tachec/dsh-skills-manage`（推荐）
   - GitHub 仓库：`github:tachec/dsh-skills-manage`
   - 本地目录：本仓库的绝对路径
4. 安装并启用 bundle。

### 使用 CLI

```powershell
dsh plugin --profile web add @tachec/dsh-skills-manage
```

从源码安装也可以：`dsh plugin --profile web add github:tachec/dsh-skills-manage`。

> Desktop 的 `desktop` profile 由桌面端托管，CLI 不允许直接修改；请在侧栏的 **插件** 页里安装。

安装后页面出现在 **设置 → Skill管理器**；左侧栏快捷入口默认显示，可在页面上关闭。

## 存储目录

默认值是用户技能目录 `~/.dsh/skills`，这也是官方提供者本来就扫描的目录。修改为一个自定义绝对路径后：

- 新建和导入的技能写入该目录；
- 插件向 `ctx.skills` 注册一个借用提供者来供给该目录，因此新技能会进入会话目录，无需重启或改 profile；
- 页面会先验证该目录确实存在且可写，再保存。

存储目录为空时回退到用户技能目录；此时不额外注册提供者，避免同一条技能被列两次。

## 左侧栏快捷入口

页面上的开关控制是否在左侧栏显示 Skill管理器入口。开关状态保存在 `~/.dsh/dsh-skills-manage/preferences.json`，同时用 `localStorage` 做启动时的同步兜底，避免刷新瞬间图标闪烁。关闭快捷入口不影响「设置 → Skill管理器」入口。

## 安全

- API 路由绑定 Host 的浏览器会话认证，写请求还要求同源。
- 技能名称必须是 kebab-case，同时也挡住了通过名称做的路径穿越。
- 删除会拒绝本身就是符号链接的目标，也拒绝文件系统根目录。
- 位于打包目录（`app.asar`）中的技能只读展示，不能在这里编辑或删除。

## 已知限制

- 技能发现是一层深：只识别 `<目录>/<名称>/SKILL.md` 和 `<目录>/<名称>.md`，更深的嵌套不会被发现（与官方提供者一致）。
- 删除是不可撤销的文件系统操作，界面会二次确认并显示确切路径。
- 与符号链接相关的技能拒绝删除，避免误删链接目标之外的内容。
- 名称必须是小写字母、数字和连字符。
- 清单在页面加载和每次显式操作时读取，没有后台轮询。

## 开发

本插件是**免构建**的普通 DSH bundle：Host 端 `index.js`、浏览器端 `client.js` 直接以源码加载，没有打包步骤。

```text
dsh-skills-manage/
├── index.js           # Host：认证路由、扫描、写入、偏好
├── client.js          # 浏览器：设置页、主面板、对话框、样式
├── cordis.patch.yml   # bundle 行
├── package.json
├── locale/{en,zh}.json # 插件市场展示文案
├── icon.svg
├── assets/            # README 截图
├── test/
│   ├── host-smoke.mjs
│   └── client-render-smoke.mjs
├── README.md
├── README.en.md
├── CHANGELOG.md
└── LICENSE
```

运行测试（无需 DSH 运行）：

```powershell
npm test        # Host API + 客户端渲染冒烟测试
npm run check   # 两端语法检查
```

Host 测试跑在临时的 `DSH_HOME` 上，不会碰到真实 profile。

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。

## 许可证

[MIT](LICENSE)
