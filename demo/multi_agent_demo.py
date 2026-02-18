"""
AgentTrace Demo: Multi-Agent Research Pipeline
===============================================
Simulates:  Orchestrator → Researcher → Writer → Reviewer

No real LLM calls — uses time.sleep() with jitter for realistic timing.
Run this after starting the backend with start.sh.
"""

import sys
import time
import random
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.dirname(__file__)))

from agenttrace import get_tracer

tracer = get_tracer("research-pipeline", backend_url="http://localhost:8000")


def jitter(base: float) -> float:
    return base + random.uniform(-base * 0.15, base * 0.25)


# ── Tool helpers ──────────────────────────────────────────────────────────────

def web_search(query: str, trace_id: str, parent_span_id: str) -> dict:
    with tracer.start_span("tool:web_search", trace_id=trace_id,
                           parent_span_id=parent_span_id, kind="tool") as span:
        span.set_attribute("query", query)
        time.sleep(jitter(0.35))
        results = random.randint(6, 12)
        span.set_attribute("results_count", results)
    return {"results": results, "top": f"Article about {query}"}


def fetch_url(url: str, trace_id: str, parent_span_id: str) -> dict:
    with tracer.start_span("tool:fetch_url", trace_id=trace_id,
                           parent_span_id=parent_span_id, kind="tool") as span:
        span.set_attribute("url", url)
        time.sleep(jitter(0.25))
        length = random.randint(3000, 8000)
        span.set_attribute("content_length", length)
    return {"content_length": length}


def llm_call(model: str, prompt_tokens: int, output_tokens: int,
             duration: float, trace_id: str, parent_span_id: str) -> str:
    with tracer.start_span(f"llm:{model}", trace_id=trace_id,
                           parent_span_id=parent_span_id, kind="llm") as span:
        span.set_attribute("model", model)
        span.set_attribute("tokens_input", prompt_tokens)
        time.sleep(jitter(duration))
        span.set_attribute("tokens_output", output_tokens)
        span.set_attribute("cost_usd", round(
            (prompt_tokens * 0.000005 + output_tokens * 0.000015), 6
        ))
    return f"[{model} output — {output_tokens} tokens]"


# ── Agents ────────────────────────────────────────────────────────────────────

def researcher_agent(topic: str, trace_id: str, parent_id: str) -> str:
    with tracer.start_span("researcher-agent", trace_id=trace_id,
                           parent_span_id=parent_id, kind="agent") as span:
        span.set_attribute("agent.name", "researcher")
        span.set_attribute("model", "gpt-4o")
        span.set_attribute("topic", topic)

        span.add_event("reasoning", {
            "thought": f"I need to research '{topic}'. Let me break this into subtopics first."
        })

        # Tool call 1: search
        search_result = web_search(topic, trace_id, span.span_id)
        span.add_event("reasoning", {
            "thought": f"Found {search_result['results']} results. Fetching the top article."
        })

        # Tool call 2: fetch article
        fetch_url(f"https://example.com/article-on-{topic.replace(' ', '-')[:30]}",
                  trace_id, span.span_id)

        # LLM: synthesise research
        span.add_event("tool_call", {"tool": "llm", "purpose": "synthesise research"})
        result = llm_call("gpt-4o", 450, 312, 1.2, trace_id, span.span_id)

        span.set_attribute("summary_length", len(result))
        span.set_attribute("sources_used", search_result["results"])
    return result


def writer_agent(research: str, topic: str, trace_id: str, parent_id: str) -> str:
    with tracer.start_span("writer-agent", trace_id=trace_id,
                           parent_span_id=parent_id, kind="agent") as span:
        span.set_attribute("agent.name", "writer")
        span.set_attribute("model", "gpt-4o")
        span.set_attribute("research_length", len(research))
        span.set_attribute("topic", topic)

        span.add_event("reasoning", {
            "thought": "I'll structure this as: intro → 3 body sections → conclusion."
        })

        article = llm_call("gpt-4o", 800, 1200, 1.8, trace_id, span.span_id)

        span.set_attribute("article_word_count", 650)
        span.set_attribute("sections", 5)
    return article


def reviewer_agent(article: str, trace_id: str, parent_id: str) -> str:
    with tracer.start_span("reviewer-agent", trace_id=trace_id,
                           parent_span_id=parent_id, kind="agent") as span:
        span.set_attribute("agent.name", "reviewer")
        span.set_attribute("model", "gpt-4-turbo")
        span.set_attribute("article_length", len(article))

        span.add_event("reasoning", {
            "thought": "Checking factual accuracy, clarity, and tone consistency."
        })

        # First review pass
        llm_call("gpt-4-turbo", 1300, 180, 0.9, trace_id, span.span_id)

        issues = random.randint(1, 3)
        span.add_event("decision", {
            "action": "request_revision",
            "issues_found": issues,
            "types": "clarity, factual accuracy",
        })

        span.add_event("reasoning", {
            "thought": f"Found {issues} issues. Applying revisions now."
        })

        # Revision pass
        final = llm_call("gpt-4-turbo", 1500, 1250, 0.7, trace_id, span.span_id)

        span.set_attribute("review_passed", True)
        span.set_attribute("revision_cycles", 1)
        span.set_attribute("issues_resolved", issues)
    return final


# ── Pipeline ──────────────────────────────────────────────────────────────────

def run_pipeline(topic: str) -> None:
    print(f"\n{'='*55}")
    print(f"  Research pipeline: \"{topic}\"")
    print(f"{'='*55}")

    with tracer.start_trace(f"research-pipeline") as trace:
        print(f"  Trace ID : {trace.trace_id}")
        print(f"  Dashboard: http://localhost:8001/trace.html?id={trace.trace_id}\n")

        with tracer.start_span("orchestrator", trace_id=trace.trace_id, kind="agent") as orch:
            orch.set_attribute("agent.name", "orchestrator")
            orch.set_attribute("topic", topic)
            orch.set_attribute("pipeline_steps", ["research", "write", "review"])
            orch.add_event("reasoning", {
                "thought": "Breaking task into: research → write → review"
            })

            print("  [1/3] Researcher agent running...")
            research = researcher_agent(topic, trace.trace_id, orch.span_id)

            print("  [2/3] Writer agent running...")
            article  = writer_agent(research, topic, trace.trace_id, orch.span_id)

            print("  [3/3] Reviewer agent running...")
            final    = reviewer_agent(article, trace.trace_id, orch.span_id)

            orch.set_attribute("pipeline_completed", True)

    print(f"\n  Done. Flush time...")
    time.sleep(0.5)  # give exporter queue a moment


if __name__ == "__main__":
    topics = [
        "quantum computing breakthroughs 2025",
        "impact of multi-agent AI on software engineering",
    ]

    for topic in topics:
        run_pipeline(topic)

    # Wait for background exporter to flush all queued spans
    print("\nFlushing remaining spans to backend...")
    tracer.flush(timeout=5.0)

    print("\nAll done!")
    print("Open the dashboard: http://localhost:8001")
