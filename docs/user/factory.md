# AI Factory

AI Factory (Labs) builds a larger piece of work with several agents. An orchestrator plans it with you in a chat, then agents build, test and review each task while you follow them on a board.

Use a normal thread for a single change. Use a factory when the work splits into tasks that can be checked on their own.

## Start a factory

You need a project that is a Git repository with at least one commit.

1. Start a new thread and turn on **Factory** under the message box, or choose **New factory** on the AI Factory page.
2. Describe what you want to build. The orchestrator writes a plan of stages and tasks. A small piece of work may have a single stage.
3. Change the plan until you agree with it: ask the orchestrator in the chat, or edit the tasks yourself.
4. Press **Run**. Nothing starts before that.

You can also start from a chat you already have. Work out a plan with the agent as usual, then ask it, for example "turn on the factory and set this up". The agent becomes the orchestrator, puts the plan on the board, and the board opens next to the chat. You still press **Run** yourself.

Agents start from the last commit, so commit changes they need before you press **Run**.

The factory works on its own Git branch, in its own folder. The files you have open do not change.

If you do not want factories, turn off **Settings → Labs → AI Factory**.

## Follow the board

A task moves from **To do** through **In progress**, **Test** and **Review** to **Done**. The agent that tests a task is never the one that built it. Work that fails its test or review goes back with the reasons, and after repeated failures to a stronger model when one is available. If a task still fails after four attempts, or its review sends it back twice, the orchestrator decides how to go on. After six, the factory asks you.

Only problems that people would run into in normal use send work back. The rest are listed on the task as minor. When a task is out of attempts because of its review, dismiss the findings that must be fixed or make them tasks of their own, and the work goes on as it is.

You can edit, add or remove tasks that have not started, and message the orchestrator at any time. The orchestrator answers questions from other agents when it can. What only you can decide appears above the board, and as a notification if you have notifications turned on.

**Pause** starts nothing new until you press **Resume**. You choose whether agents finish what they are doing or stop at once.

## Choose the models

By default, the orchestrator picks a model for each task. To decide yourself, either:

- Tell the orchestrator, for example "use Haiku at low effort for easy tasks and Opus at high effort for hard ones".
- Open **Models** and choose a model and effort for each difficulty, and for testing and review.

A model you set on a single task wins over both.

## Watch the cost

The factory shows what all its agents cost together, the orchestrator included. Click the amount to see which tasks and models it went to.

- **≈** means that Better Code worked out part of the cost from a price list.
- **At least** means that some use could not be counted, such as a model without a known price or an interrupted turn, so the real cost is higher.

Set a **Cost limit** to stop new work at an amount in US dollars. When the factory reaches it, tasks in progress still get finished, tested and reviewed, so the final cost can be somewhat higher than the limit. Raise the limit to go on.

A model without a known price does not count toward the limit. The factory names such models next to the limit. You can [set their price](./usage.md) yourself.

## Use the result

When the plan is finished, the factory shows a report of what was built, how it was tested, and what was left out. From there you can:

- **View changes** to read the whole diff in a new thread, where you can also ask an agent for corrections.
- **Merge** into the branch that was checked out when the factory started. This happens on your computer and pushes nothing. If there is a conflict, your files stay as they were.
- **Create a pull request**, if the project has a remote.

**Timeline**, in the **More actions** menu, lists everything that happened, including who decided it.
