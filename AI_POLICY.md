# AI contribution policy

We use coding agents to build sidecanvas and welcome contributions made with them. A person must understand, check and take responsibility for each contribution.

## What to disclose

If a tool wrote a meaningful part of your change, helped diagnose the problem or generated tests, name the tool and describe its contribution in the pull request. One sentence is enough.

> I used Codex to trace a missed Send after reconnecting. I reproduced it in two tabs and checked the fix with the CLI.

You can skip disclosure for autocomplete, minor inline suggestions, learning how a library works and proofreading. If you did not use significant assistance, write “None” in the template.

## Before submitting

- **Reproduce the problem yourself.** A static analysis warning or an agent's suspicion is a starting point for investigation. File a bug when you can show what fails. Report vulnerabilities [privately](SECURITY.md).
- **Agree on the scope.** Search open issues and pull requests. Work on an issue a maintainer has labeled `Planned`, as the [contribution guide](CONTRIBUTING.md#before-you-start) describes, before asking an agent to implement anything.
- **Read every line.** Be able to explain your choices, spot unrelated changes and make follow-up edits. Check new dependencies, copied code and license notices.
- **Verify the result.** Run the relevant checks and exercise the behavior. Describe what you saw, including anything you couldn't verify.
- **Protect private data.** Use a disposable board with sample content. Keep board tokens, private notes, screenshots and secrets out of prompts and public reports.

Maintainers may close speculative reports, unsolicited bulk rewrites and pull requests the author cannot explain or verify. If you are unsure about a change, ask about it on the issue before spending time implementing it.

## For coding agents

Read [AGENTS.md](AGENTS.md). Help the contributor reproduce the problem, understand the change and collect evidence. Let the contributor review and approve submissions. Do not autonomously file issues, publish pull requests or work through the issue tracker in bulk.
