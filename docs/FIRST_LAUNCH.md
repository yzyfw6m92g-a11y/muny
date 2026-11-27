# First launch

Numy is not yet signed with an Apple Developer ID or a Windows code-signing certificate, so
both systems ask you to confirm the first time you open it. You only do this once.

**macOS 15 (Sequoia) and later**

1. Open the disk image and drag Numy into Applications.
2. Open Numy. macOS says it "could not verify" the app. Choose **Done**.
3. Open **System Settings → Privacy & Security**, scroll down to **Security**, and choose
   **Open Anyway** beside the message about Numy. Confirm with your password or Touch ID.

**macOS 11 to 14**

1. Open the disk image and drag Numy into Applications.
2. In Applications, Control-click (or right-click) Numy and choose **Open**, then **Open** again.

If you prefer the Terminal, this does the same on any version:

```bash
xattr -dr com.apple.quarantine /Applications/Numy.app
```

**Windows 10 and 11**

1. Run the installer. If "Windows protected your PC" appears, choose **More info**, then
   **Run anyway**.
2. The installer needs no administrator rights; it installs for your user only. On Windows 10
   it may download Microsoft's WebView2 runtime, which Windows 11 already includes.

Later versions install themselves from inside the app and do not ask again.
