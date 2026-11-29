kubectl proxy --port=8001 >/tmp/k8s-proxy.log 2>&1 &
PROXY_PID=$!
sleep 2
ulimit -n 65536
k6 run load-test-1000vu.js
kill "$PROXY_PID" 2>/dev/null || true