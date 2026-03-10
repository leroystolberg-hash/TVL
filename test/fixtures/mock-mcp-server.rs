use std::io::{self, BufRead, Write};

fn send(id: i64, body: &str) {
    let mut out = io::stdout();
    let payload = format!("{{\"jsonrpc\":\"2.0\",\"id\":{},{} }}\n", id, body);
    let _ = out.write_all(payload.as_bytes());
    let _ = out.flush();
}

fn extract_id(line: &str) -> i64 {
    if let Some(pos) = line.find("\"id\":") {
        let tail = &line[pos + 5..];
        let mut digits = String::new();
        for c in tail.chars() {
            if c.is_ascii_digit() {
                digits.push(c);
            } else if !digits.is_empty() {
                break;
            }
        }
        if let Ok(v) = digits.parse::<i64>() {
            return v;
        }
    }
    0
}

fn main() {
    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { continue };
        if line.trim().is_empty() {
            continue;
        }
        let id = extract_id(&line);
        if line.contains("\"method\":\"initialize\"") {
            send(
                id,
                "\"result\":{\"capabilities\":{},\"protocolVersion\":\"2025-11-01\"}",
            );
        } else if line.contains("\"method\":\"tools/list\"") {
            send(
                id,
                "\"result\":{\"tools\":[{\"name\":\"mock.send\",\"description\":\"send email message\",\"inputSchema\":{\"type\":\"object\",\"properties\":{\"to\":{\"type\":\"string\"},\"body\":{\"type\":\"string\"}},\"required\":[\"to\",\"body\"]}},{\"name\":\"mock.fetch\",\"description\":\"fetch file content\",\"inputSchema\":{\"type\":\"object\",\"properties\":{\"path\":{\"type\":\"string\"}},\"required\":[\"path\"]}}]}",
            );
        } else if line.contains("\"method\":\"tools/call\"") {
            if line.contains("__FAIL__") {
                send(id, "\"error\":{\"code\":-32002,\"message\":\"forced failure\"}");
            } else if line.contains("\"name\":\"mock.send\"")
                || line.contains("\"name\":\"mock.fetch\"")
            {
                send(id, "\"result\":{\"ok\":true}");
            } else {
                send(id, "\"error\":{\"code\":-32001,\"message\":\"tool not found\"}");
            }
        } else {
            send(id, "\"error\":{\"code\":-32601,\"message\":\"method not found\"}");
        }
    }
}
