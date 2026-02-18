#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "AgentTrace — starting up"
echo "─────────────────────────────────────────────"

# Install dependencies if needed
if ! python -c "import fastapi" &>/dev/null; then
  echo "Installing dependencies..."
  pip install -r requirements.txt -q
fi

# Kill any previous instances on these ports
lsof -ti:8000 | xargs kill -9 2>/dev/null || true
lsof -ti:8001 | xargs kill -9 2>/dev/null || true
sleep 0.5

# Start FastAPI backend
echo "Starting backend   → http://localhost:8000"
uvicorn backend.main:app --port 8000 --reload --log-level warning &
BACKEND_PID=$!

# Start static file server for dashboard
echo "Starting dashboard → http://localhost:8001"
python -m http.server 8001 --directory dashboard &>/dev/null &
DASH_PID=$!

sleep 1.5
echo "─────────────────────────────────────────────"
echo ""
echo "  Backend API : http://localhost:8000/docs"
echo "  Dashboard   : http://localhost:8001"
echo ""
echo "Run the demo:  python demo/multi_agent_demo.py"
echo ""
echo "Press Ctrl+C to stop all servers."
echo ""

trap "echo ''; echo 'Stopping...'; kill $BACKEND_PID $DASH_PID 2>/dev/null; exit 0" INT TERM

wait
