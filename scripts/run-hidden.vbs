Option Explicit

If WScript.Arguments.Count <> 3 Then WScript.Quit 2

Dim shell, quote, command
Set shell = CreateObject("WScript.Shell")
quote = Chr(34)
command = quote & WScript.Arguments(0) & quote _
    & " --env-file=" & quote & WScript.Arguments(1) & quote _
    & " " & quote & WScript.Arguments(2) & quote

' Keep the task running until Node exits and return its exit code to Task Scheduler.
WScript.Quit shell.Run(command, 0, True)
