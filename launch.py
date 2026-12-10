"""Open the camera as its own window. Pass --boxes to draw face, hand, and body boxes."""

import argparse
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PORT = 8733
CREATE_NO_WINDOW = 0x08000000
DETACHED_PROCESS = 0x00000008
CREATE_NEW_PROCESS_GROUP = 0x00000200


def server_up():
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/", timeout=0.4) as response:
            return response.status == 200
    except Exception:
        return False


def start_server():
    if server_up():
        return
    flags = 0
    if sys.platform == "win32":
        flags = CREATE_NO_WINDOW | DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    subprocess.Popen(
        [sys.executable, "-m", "http.server", str(PORT)],
        cwd=ROOT,
        creationflags=flags,
    )
    for _ in range(50):
        if server_up():
            return
        time.sleep(0.1)
    raise SystemExit("The camera didn't start.")


def browser():
    candidates = [
        Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
        Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    ]
    for path in candidates:
        if path.exists():
            return path
    return None


def main():
    parser = argparse.ArgumentParser(description="Open the camera window.")
    parser.add_argument("--boxes", action="store_true", help="Draw boxes around the face, hands, and body.")
    args = parser.parse_args()
    start_server()
    exe = browser()
    if exe is None:
        raise SystemExit("Install Edge or Chrome to open the camera.")
    query = f"?v={int(time.time())}"
    if args.boxes:
        query += "&boxes=1"
    subprocess.Popen(
        [
            str(exe),
            f"--app=http://127.0.0.1:{PORT}/{query}",
            "--start-maximized",
            "--new-window",
            "--autoplay-policy=no-user-gesture-required",
        ]
    )


if __name__ == "__main__":
    main()
