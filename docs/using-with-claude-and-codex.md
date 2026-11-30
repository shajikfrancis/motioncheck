# Using MotionCheck with Claude Code and Codex

MotionCheck has two parts, and you need both:

1. **The tool:** the `motioncheck` command, which captures, analyzes, compares and exports.
2. **The skill:** [`skills/motioncheck/SKILL.md`](../skills/motioncheck/SKILL.md), which tells the coding agent how to use the tool.

The same skill file is used for both agents. Only the install folder and the way you call it differ.

> **Testing status:** the command-line tool is covered by automated tests. The skill has not yet been run from start to finish in a live Claude Code or Codex session. The Codex steps below follow OpenAI's documentation and have not been tried in Codex. Check the first results carefully.

The skill runs commands on your computer, so use it in a coding agent that can do that. It is not designed for an ordinary chat window.

## Step 1: set up the tool (both agents)

You need [Node.js](https://nodejs.org/) 22 or later, [Git](https://git-scm.com/) and, for MP4 and GIF input, [FFmpeg](https://ffmpeg.org/download.html) on your `PATH`.

The commands are written for Windows PowerShell. Run them one at a time.

The GitHub repository is still named `framesleuth`, so the address and folder below use that name. The tool and its command are MotionCheck and `motioncheck`.

```powershell
git clone https://github.com/shajikfrancis/framesleuth.git
```

```powershell
cd framesleuth
```

```powershell
npm ci
```

```powershell
npm run setup:browser
```

```powershell
npm run build
```

Make the `motioncheck` command available from any folder:

```powershell
npm link
```

```powershell
motioncheck --version
```

It should print `0.1.0`. If PowerShell says that running scripts is disabled, use `motioncheck.cmd --version`. If you would rather not run `npm link`, give your agent the clone's location, and it can run `node <that folder>\dist\cli\main.js` instead.

## Step 2: install the skill

Run these from the MotionCheck folder. Install for one agent or both.

| | Claude Code | Codex |
|---|---|---|
| For all your projects | `$HOME\.claude\skills\motioncheck\` | `$HOME\.agents\skills\motioncheck\` |
| For one project | `<project>\.claude\skills\motioncheck\` | `<project>\.agents\skills\motioncheck\` |
| Call it by name | `/motioncheck` | `$motioncheck`, or pick it from `/skills` |

### Claude Code

```powershell
New-Item -ItemType Directory -Force "$HOME\.claude\skills"
```

```powershell
Copy-Item -Recurse -Force .\skills\motioncheck "$HOME\.claude\skills\"
```

Start a new session and type `/motioncheck`. If it is not listed, restart Claude Code. See [Claude Code's skills documentation](https://code.claude.com/docs/en/skills).

### Codex

```powershell
New-Item -ItemType Directory -Force "$HOME\.agents\skills"
```

```powershell
Copy-Item -Recurse -Force .\skills\motioncheck "$HOME\.agents\skills\"
```

In Codex CLI or the IDE extension, run `/skills`, or type `$` and choose `motioncheck`. In the ChatGPT desktop app, OpenAI's page says to type `@` to select a skill. Codex normally detects new skills by itself; restart it if this one does not appear. See [OpenAI's skills documentation](https://learn.chatgpt.com/docs/build-skills).

### One project only

To share the skill with everyone working on a project, copy the `skills\motioncheck` folder into that project's `.claude\skills\` (Claude Code) or `.agents\skills\` (Codex) folder. Either way, the file must end up at `...\skills\motioncheck\SKILL.md`.

## Step 3: ask for what you need

Open the agent **in the project you want to change**. A good request names:

- **the reference:** a local page, a `localhost` URL, an MP4 or a GIF;
- **the part:** which element, which action (load, hover or click) or which time range;
- **the destination:** which of your components should get the motion, or "don't change any code".

Start the request with `/motioncheck` in Claude Code or `$motioncheck` in Codex. The rest of the wording is the same. Replace the file and component names below with your own.

### Learn how something moves

Claude Code:

```text
/motioncheck Inspect the click animation on .save-button at http://localhost:5173/settings and write a motion spec. Don't change any code.
```

Codex:

```text
$motioncheck Inspect the click animation on .save-button at http://localhost:5173/settings and write a motion spec. Don't change any code.
```

### Apply a video's rhythm to your component

```text
/motioncheck Study C:\Videos\card-entrance.mp4 from 0.2s to 1.4s. Apply the same timing and stagger to my PricingCards component. Keep our colours and layout. Include a reduced-motion version.
```

### Find out why two versions feel different

```text
/motioncheck My modal at http://localhost:5173/new feels different from reference/modal.html. Compare their timing and tell me what is off. Don't fix it yet.
```

In Codex, begin the last two with `$motioncheck`.

You can also ask without naming the skill. Both agents can choose it from its description, but naming it makes sure it is used.

## A first try with the demo

Open your agent in the MotionCheck folder and ask (use `$motioncheck` in Codex):

```text
/motioncheck Study the load animation in demo/reference/index.html and write the motion spec. Don't change any code.
```

Check its answer against the demo's known values:

| Element | Starts at | Lasts |
|---|---:|---:|
| First card (`card-tide`) | 80 ms | 520 ms |
| Second card (`card-water`) | 170 ms | 520 ms |
| Third card (`card-wind`) | 260 ms | 520 ms |
| Button (`sync-button`) | 420 ms | 320 ms |

These should be reported as **measured**. To test comparison:

```text
/motioncheck Compare demo/reference/index.html with demo/variant/index.html on load and tell me what changed.
```

It should report that the third card starts 120 ms later in the variant.

## What the agent should give you

1. **A motion spec:** timing, easing, movement, opacity and stagger, with each value marked measured, estimated or unavailable.
2. **Your own version** of the animation, if you asked for one, with a reduced-motion variant.
3. **A comparison** with the reference, including anything that still differs.

Treat these as warning signs and ask the agent to correct them:

- an easing taken from a video described as "the original easing";
- tolerances loosened until the comparison passes;
- another product's code, images, fonts or branding copied into your project;
- a "match" with no `compare` command or report to support it.

To check by eye, run the viewer yourself in a terminal from the project folder, then open the address it prints. Use the folders the agent reports.

```powershell
motioncheck view .motioncheck\name\ref .motioncheck\name\candidate
```

## Sandbox and permissions

Your agent may ask before it runs commands. MotionCheck needs to:

- run `motioncheck`, `ffmpeg` and `ffprobe`;
- start headless Chromium;
- open a temporary server on your own computer (`127.0.0.1`);
- write its results into your project, normally under `.motioncheck\`.

Codex's sandbox can restrict network access and writing outside the project folder, so a capture may fail or ask for approval. This has not been tested with MotionCheck. If it happens, read the request and approve that command if you are happy with it, or run the `motioncheck` command in your own terminal and give the agent the result folder. Installing the tool downloads packages and a browser, so do Step 1 yourself, outside the agent. See [Codex's approvals and security documentation](https://developers.openai.com/codex/agent-approvals-security).

## Limits to keep in mind

- Only local files and `localhost` pages can be captured. For an animation on a public website, use a screen recording that you are allowed to use.
- Values from MP4 and GIF are estimates. They work best with separate, solid shapes on a plain background.
- Adding `data-motion="name"` to animated elements makes results easier to read and match.

The [README](../README.md#known-limitations) has the full list.

## Update or remove

To update, run these in the MotionCheck folder, then repeat the copy command from Step 2:

```powershell
git pull
```

```powershell
npm ci
```

```powershell
npm run setup:browser
```

```powershell
npm run build
```

To remove the skill, delete its `motioncheck` folder from the location in the table above. To remove the linked command, run `npm unlink -g motioncheck`.

## Problems

| Problem | What to do |
|---|---|
| The skill is not listed | Check that the path ends in `skills\motioncheck\SKILL.md`, then restart the agent |
| `motioncheck` is not recognized | Open a new terminal after `npm link`. If that does not help, see [Command not recognized](#command-not-recognized) |
| `Playwright's Chromium is not installed` | Run `npm run setup:browser` in the MotionCheck folder |
| `ffmpeg was not found` | Install FFmpeg and open a new terminal |
| The agent answers without running MotionCheck | Name the skill at the start of your request and ask for the commands it ran |

More fixes are in the [README troubleshooting table](../README.md#troubleshooting).

### Command not recognized

If `npm link` succeeded but PowerShell says `motioncheck` or `motioncheck.cmd` "is not recognized", npm's global folder is probably not on your `PATH`. Find that folder (on Windows it is usually `%APPDATA%\npm`):

```powershell
npm prefix -g
```

Check that it contains `motioncheck.cmd`:

```powershell
Test-Path "$(npm prefix -g)\motioncheck.cmd"
```

If this shows `False`, run `npm link` again from the MotionCheck folder. If it shows `True`, add the folder for the current PowerShell window:

```powershell
$env:Path += ";$(npm prefix -g)"
```

```powershell
motioncheck.cmd --version
```

To keep the fix:

1. Press **Start**, search for **Edit environment variables for your account**, and open it.
2. Under **User variables**, select **Path** and click **Edit**. If there is no `Path` entry, click **New** and name it `Path`.
3. Add the folder that `npm prefix -g` printed, and keep the existing entries. Other commands installed globally in that folder become available too.
4. Click **OK** to close the windows.
5. Fully quit and reopen your terminal, editor and coding agent so they read the new `PATH`. If the command is still not found, sign out of Windows and back in.

If you would rather not change `PATH`, run the command by its full path:

```powershell
& "$(npm prefix -g)\motioncheck.cmd" --version
```

You can also give your agent the clone's location, and it can run `node <that folder>\dist\cli\main.js`.
