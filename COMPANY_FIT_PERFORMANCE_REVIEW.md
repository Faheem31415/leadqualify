# Company Fit Performance Review

## Provider configuration update

- Removed Cerebras from the configured provider pool because it is not a free-tier option for this project.
- Current default failover order: Groq, Gemini, NVIDIA, Cloudflare.
- Removed Cerebras environment variables and production provider-pool checks.

## Performance verification

The company-fit and title-fit stages now schedule fixed, idempotent lead batches concurrently for a single campaign and distribute successful requests across healthy providers. The 50,000-lead / 6-minute target still has not been validated by a live benchmark in this environment. Actual throughput depends on approved aggregate provider RPM/TPM, model latency, response size, batch size, and worker concurrency; free-tier quotas cannot guarantee this target.
