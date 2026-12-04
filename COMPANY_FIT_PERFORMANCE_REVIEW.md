# Company Fit Performance Review

## Provider configuration update

- Removed Cerebras from the configured provider pool because it is not a free-tier option for this project.
- Current default failover order: Groq, Gemini, NVIDIA, Cloudflare.
- Removed Cerebras environment variables and production provider-pool checks.

## Performance verification

The 50,000-lead / 6-minute target has not been validated by a live benchmark in this environment. Actual throughput depends on active provider free-tier quotas, model latency, request batching, and concurrency settings.
