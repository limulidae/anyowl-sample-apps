package main

import (
	"bufio"
	"fmt"
	"os"
	"syscall"
	"unsafe"
)

// hold keeps the window open for reading when Windows opened it only for this program. In a terminal, it does nothing.
func hold() {
	var ids [2]uint32
	n, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetConsoleProcessList").Call(uintptr(unsafe.Pointer(&ids[0])), 2)
	if n == 1 {
		fmt.Print("\nPress Enter to close.")
		_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
	}
}

// Windows shows the letters of other languages only when it is told that the text is UTF-8.
func init() { _, _, _ = syscall.NewLazyDLL("kernel32.dll").NewProc("SetConsoleOutputCP").Call(65001) }
