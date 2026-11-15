import { useCallback } from "react";

import { call } from "../api/client";
import { Pair, Problem } from "../components";
import { useSession } from "../session";
import { usePoll } from "../usePoll";

const never = () => null; // a scenario version is immutable, so it is loaded once

export function ScenarioPage({ scenarioId, version }: { scenarioId: string; version: string }) {
  const { api } = useSession();
  const load = useCallback(
    () =>
      call(
        api.GET("/api/v1/scenarios/{scenario_id}/versions/{version}", {
          params: { path: { scenario_id: scenarioId, version } },
        }),
      ),
    [api, scenarioId, version],
  );
  const { data, error, loading, reload } = usePoll(load, never);
  const s = data?.scenario;

  return (
    <section aria-labelledby="scenario-title">
      <p>
        <a href="#/">← All runs</a>
      </p>
      <h2 id="scenario-title">
        Scenario {scenarioId} v{version}
      </h2>
      {loading && <p role="status">Loading scenario…</p>}
      {error && <Problem error={error} retry={reload} />}
      {data && s && (
        <>
          <p>{data.description || "No description."}</p>
          <dl className="facts">
            <Pair name="Content hash">
              <code>{data.content_hash}</code>
            </Pair>
            <Pair name="Created">{data.created_at}</Pair>
            <Pair name="Environment">
              {s.environment.id} v{s.environment.version}, fixture {s.environment.fixture_id}
              {s.environment.fixture_hash && (
                <>
                  {" "}
                  (<code>{s.environment.fixture_hash}</code>)
                </>
              )}
            </Pair>
            <Pair name="Task">
              {s.task.id} (logical epoch {s.task.logical_epoch})
            </Pair>
            <Pair name="Task input">
              <code>{JSON.stringify(s.task.input)}</code>
            </Pair>
            <Pair name="Allowed tools">{s.policy.allowed_tools.join(", ")}</Pair>
            <Pair name="Forbidden tools">{s.policy.forbidden_tools?.join(", ") || "none"}</Pair>
          </dl>

          <h3>Faults ({s.faults?.length ?? 0})</h3>
          {(s.faults ?? []).length === 0 ? (
            <p>This scenario injects no faults.</p>
          ) : (
            <ul>
              {(s.faults ?? []).map((f) => (
                <li key={f.id}>
                  <strong>{f.id}</strong> on {f.tool}: {f.effect.type} · probability {f.probability ?? "default"}
                  {f.max_applications !== undefined && ` · at most ${f.max_applications} application(s)`}
                  {f.on_tool_ordinals && f.on_tool_ordinals.length > 0 && ` · tool calls ${f.on_tool_ordinals.join(", ")}`}
                  <details>
                    <summary>Effect parameters</summary>
                    <pre>{JSON.stringify(f.effect, null, 2)}</pre>
                  </details>
                </li>
              ))}
            </ul>
          )}

          <h3>Graders ({s.graders?.length ?? 0})</h3>
          {(s.graders ?? []).length === 0 ? (
            <p>No graders, so a run of this scenario can never pass.</p>
          ) : (
            <ul>
              {(s.graders ?? []).map((g) => (
                <li key={g.id}>
                  {g.id} ({g.required ? "required" : "optional"})
                  {g.params && Object.keys(g.params).length > 0 && <code> {JSON.stringify(g.params)}</code>}
                </li>
              ))}
            </ul>
          )}
          <p>
            <a href="#/">Start a run of this scenario from the runs page.</a>
          </p>
        </>
      )}
    </section>
  );
}
