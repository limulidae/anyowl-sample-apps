# Sample apps for AnyOwl

These are only samples. [AnyOwl](https://github.com/limulidae/AnyOwl) does not need them, and it does not belong to any app: every app, on any platform, can connect to it.

AnyOwl lets an app use the AI that a person already has. Each sample shows one way to do that. Try one, or copy its code into your own app.

## Try one

You need [AnyOwl](https://github.com/limulidae/AnyOwl/blob/main/INSTALL.md) on your computer. The first time, it asks you if the app may use your AI.

| | Windows | Mac | Linux |
| --- | --- | --- | --- |
| **Small talk**<br>A small chat in your browser. You choose the AI and its model, and it can search the web | [Download](https://github.com/limulidae/anyowl-sample-apps/releases/latest/download/Small-talk-Windows.exe) | [Download](https://github.com/limulidae/anyowl-sample-apps/releases/latest/download/Small-talk-Mac.zip) | [Run it](#linux) |
| **Sum up**<br>Drop a text file on it and read the short version. You choose the AI and its model | [Download](https://github.com/limulidae/anyowl-sample-apps/releases/latest/download/Sum-up-Windows.exe) | [Download](https://github.com/limulidae/anyowl-sample-apps/releases/latest/download/Sum-up-Mac.zip) | [Run it](#linux) |

There is nothing to install. Open the file, and the app shows its page in your browser. It stops when you close that page. To remove an app, delete its file.

### Windows

Windows does not know these samples, so it shows "Windows protected your PC". Press **More info**, then **Run anyway**. Some newer PCs have Smart App Control. It blocks samples like these and offers no such button.

### Mac

Double-click the .zip, then open the app inside it. The Mac does not know these samples and stops them the first time. Press **Done**, open **System Settings > Privacy & Security**, scroll down, press **Open Anyway** and enter your password.

### Linux

```sh
curl -L https://github.com/limulidae/anyowl-sample-apps/releases/latest/download/Small-talk-Linux-$(uname -m).tar.gz | tar xz && ./small-talk
```

```sh
curl -L https://github.com/limulidae/anyowl-sample-apps/releases/latest/download/Sum-up-Linux-$(uname -m).tar.gz | tar xz && ./sum-up
```

## Copy one

**An app on the person's computer** talks to AnyOwl directly, with plain HTTP and JSON.

| | |
| --- | --- |
| [apps](apps) | The two apps that you can download, in Go. Everything about AnyOwl is in one file, [owl.go](apps/owl/owl.go). |
| [sum-up](sum-up) | Sum up for the terminal, one file in each language: [JavaScript](sum-up/sum-up.mjs), [Python](sum-up/sum-up.py), [PHP](sum-up/sum-up.php), [Java](sum-up/SumUp.java), [C#](sum-up/csharp/Program.cs) and [Go](sum-up/sum-up.go) |

**A website or a phone app** has its own server. AnyOwl on the person's computer connects to that server with a WebSocket.

| | |
| --- | --- |
| [small-talk-site](small-talk-site) | The same chat as a website, with a server in [Node](small-talk-site/node/server.js), [Python](small-talk-site/python/server.py), [PHP](small-talk-site/php/server.php), [Java](small-talk-site/java/Server.java), [C#](small-talk-site/csharp/Program.cs) and [Go](small-talk-site/go/main.go) |
| [smallest-site](smallest-site) | How little code a server needs. Not for real use. |

The first comment in each file says how to run it. The JavaScript samples use the package `anyowl`. Until it is on npm, clone [AnyOwl](https://github.com/limulidae/AnyOwl) next to this repository.

Your own app: [a program](https://github.com/limulidae/AnyOwl/blob/main/docs/program.md), [a website](https://github.com/limulidae/AnyOwl/blob/main/docs/website.md), [the whole protocol](https://github.com/limulidae/AnyOwl/blob/main/spec/README.md).

[anyowl.json](anyowl.json) lists the apps of this repository, [in the form that AnyOwl reads](https://github.com/limulidae/AnyOwl/blob/main/spec/apps.md).

[Apache License 2.0](LICENSE)
