import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Gauge } from 'k6/metrics';

// const BASE_URL = __ENV.TARGET_URL || 'https://group2-retail-staging.sctp-sandbox.com';
const BASE_URL = __ENV.TARGET_URL || 'https://group2-shop.sctp-sandbox.com';
const K8S_PROXY = __ENV.K8S_PROXY || 'http://127.0.0.1:8001';
const NAMESPACE = __ENV.K8S_NAMESPACE || 'retail-staging';

// Custom k6 metrics for Kubernetes pod monitoring
const podsRunning = new Gauge('k8s_pods_running');
const podsReady = new Gauge('k8s_pods_ready');
const podsPending = new Gauge('k8s_pods_pending');

export const options = {
  scenarios: {
    // // 1. Main 1,000 VU load test
    // load_test: {
    //   executor: 'ramping-vus',
    //   exec: 'runLoadTest',
    //   stages: [
    //     { duration: '30s', target: 100 },
    //     { duration: '1m', target: 500 },
    //     { duration: '1m', target: 1000 },
    //     { duration: '30s', target: 0 },
    //   ],
    // },
    // // 1 VU
    // load_test: {
    //   executor: 'constant-vus',
    //   exec: 'runLoadTest',
    //   vus: 1,
    //   duration: '1m',
    // },
    //Spike Test (great for a 2-minute live demo of HPA scaling):
    load_test: {
      executor: 'ramping-vus',
      exec: 'runLoadTest',
      stages: [
        { duration: '15s', target: 10 },  // Baseline
        { duration: '10s', target: 250 }, // Sudden traffic spike
        { duration: '45s', target: 250 }, // Hold spike to trigger HPA
        { duration: '15s', target: 10 },  // Drop back to baseline
        { duration: '15s', target: 0 },   // Cool-down
      ],
    },
    // //2. Constant Arrival Rate (fixed RPS regardless of server latency):
    // load_test: {
    //   executor: 'constant-arrival-rate',
    //   exec: 'runLoadTest',
    //   rate: 30,             // 30 iterations per second
    //   timeUnit: '1s',
    //   duration: '2m',
    //   preAllocatedVUs: 50,
    //   maxVUs: 200,
    // },
    // 2. Background pod monitor (1 VU polling every 5s for the 3m test)
    pod_monitor: {
      executor: 'constant-vus',
      exec: 'monitorPods',
      vus: 1,
      duration: '2m',
    },
  },
  thresholds: {
    'http_req_duration{scenario:load_test}': ['p(95)<2000'],
    'http_req_failed{scenario:load_test}': ['rate<0.05'],
  },
};

export function runLoadTest() {
  // Pass responseType: 'none' per request so we don't discard JSON for the pod_monitor scenario
  const params = { responseType: 'none' };

  group('Browse Home & Catalog', () => {
    const homeRes = http.get(`${BASE_URL}/home`, params);
    check(homeRes, { 'home 200': (r) => r.status === 200 });
    sleep(Math.random() * 2 + 1);

    const catalogRes = http.get(`${BASE_URL}/catalog`, params);
    check(catalogRes, { 'catalog 200': (r) => r.status === 200 });
    sleep(Math.random() * 2 + 1);
  });

  group('Check Cart', () => {
    const cartRes = http.get(`${BASE_URL}/cart`, params);
    check(cartRes, { 'cart 200': (r) => r.status === 200 });
    sleep(Math.random() * 2 + 1);
  });
}

export function monitorPods() {
  const res = http.get(`${K8S_PROXY}/api/v1/namespaces/${NAMESPACE}/pods`);

  if (res.status === 200) {
    const data = res.json();
    let running = 0;
    let ready = 0;
    let pending = 0;

    for (const pod of data.items || []) {
      const phase = pod.status && pod.status.phase;
      if (phase === 'Running') running++;
      if (phase === 'Pending') pending++;

      const conditions = (pod.status && pod.status.conditions) || [];
      if (conditions.some((c) => c.type === 'Ready' && c.status === 'True')) {
        ready++;
      }
    }

    podsRunning.add(running);
    podsReady.add(ready);
    podsPending.add(pending);

    console.log(
      `[Pod Monitor | ${NAMESPACE}] Running: ${running}, Ready: ${ready}, Pending: ${pending}`
    );
  } else {
    console.warn(`[Pod Monitor] K8s proxy returned HTTP ${res.status}`);
  }

  sleep(5);
}