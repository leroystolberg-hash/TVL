package main

import (
    "bufio"
    "fmt"
    "os"
    "strings"
)

func extractID(line string) int {
    idx := strings.Index(line, "\"id\":")
    if idx < 0 {
        return 0
    }
    tail := line[idx+5:]
    digits := ""
    for _, ch := range tail {
        if ch >= '0' && ch <= '9' {
            digits += string(ch)
        } else if len(digits) > 0 {
            break
        }
    }
    var id int
    fmt.Sscanf(digits, "%d", &id)
    return id
}

func send(id int, body string) {
    fmt.Printf("{\"jsonrpc\":\"2.0\",\"id\":%d,%s}\n", id, body)
}

func main() {
    scanner := bufio.NewScanner(os.Stdin)
    for scanner.Scan() {
        line := scanner.Text()
        if strings.TrimSpace(line) == "" {
            continue
        }
        id := extractID(line)
        switch {
        case strings.Contains(line, "\"method\":\"initialize\""):
            send(id, "\"result\":{\"capabilities\":{},\"protocolVersion\":\"2025-11-01\"}")
        case strings.Contains(line, "\"method\":\"tools/list\""):
            send(id, "\"result\":{\"tools\":[{\"name\":\"mock.send\",\"description\":\"send email message\",\"inputSchema\":{\"type\":\"object\",\"properties\":{\"to\":{\"type\":\"string\"},\"body\":{\"type\":\"string\"}},\"required\":[\"to\",\"body\"]}}]}")
        case strings.Contains(line, "\"method\":\"tools/call\""):
            send(id, "\"result\":{\"ok\":true}")
        default:
            send(id, "\"error\":{\"code\":-32601,\"message\":\"method not found\"}")
        }
    }
}
