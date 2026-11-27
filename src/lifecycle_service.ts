import { z } from "zod";

export const ObjectRequest = z.object({
  kind: z.enum(["donor_receipt", "volunteer_reminder", "campaign_report"]),
  key: z.string().min(1),
  created_at: z.string().datetime(),
});
export type ObjectRequest = z.infer<typeof ObjectRequest>;

export function lifecycleDecision(input: ObjectRequest, now: Date, ttlDays = 30): "retain" | "expire" {
  const age = now.getTime() - new Date(input.created_at).getTime();
  return age >= ttlDays * 24 * 60 * 60 * 1000 ? "expire" : "retain";
}

type Envelope<T> = { ok: boolean; data?: T; error?: { code?: string; message?: string } };
export class InfraiClient {
  private key: string;
  private baseUrl = "https://api.infrai.cc";

  constructor(key: string) { this.key = key; }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await fetch(this.baseUrl + path, {
        method,
        headers: { Authorization: "Bearer " + this.key, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const envelope = await response.json() as Envelope<T>;
      if (!envelope.ok) throw new Error(envelope.error?.message ?? envelope.error?.code ?? "Infrai request rejected");
      if (response.status !== 429) return envelope.data as T;
      const retryAfter = Number(response.headers.get("retry-after") ?? "1");
      await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000 * (attempt + 1)));
    }
    throw new Error("request retry limit reached");
  }

  infrai = {
    storage: {
      bucket: {
        create: (body: { name: string }) => this.call("POST", "/v1/storage/bucket/create", body),
        delete: (bucket: string) => this.call("DELETE", `/v1/storage/bucket/delete/${bucket}`),
        set_lifecycle: (bucket: string, body: unknown) => this.call("POST", `/v1/storage/bucket/set_lifecycle/${bucket}`, body),
      },
    },
    cron: {
      create: (body: { cron_expr: string; task: string }) => this.call<{ job_id: string }>("POST", "/v1/cron/create", body),
      delete: (id: string) => this.call("DELETE", `/v1/cron/delete/${id}`),
    },
  };
}

export async function configureLifecycle(client: InfraiClient, bucket: string, taskUrl: string) {
  let created = false;
  let jobId: string | undefined;
  try {
    await client.infrai.storage.bucket.create({ name: bucket });
    created = true;
    await client.infrai.storage.bucket.set_lifecycle(bucket, {
      rules: [{ prefix: "" }],
    });
    const result = await client.infrai.cron.create({ cron_expr: "0 3 * * *", task: taskUrl });
    jobId = result.job_id;
    return result;
  } catch (error) {
    if (jobId) await client.infrai.cron.delete(jobId);
    if (created) await client.infrai.storage.bucket.delete(bucket);
    throw error;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const key = process.env.INFRAI_API_KEY;
  if (!key) throw new Error("Set INFRAI_API_KEY before starting the service");
  const bucket = process.env.INFRAI_BUCKET ?? "nonprofit-throwaway";
  const taskUrl = process.env.SWEEP_TASK_URL ?? "https://example.invalid/nonprofit/sweep";
  const result = await configureLifecycle(new InfraiClient(key), bucket, taskUrl);
  console.log(JSON.stringify({ bucket, sweep_job_id: result.job_id }));
}
