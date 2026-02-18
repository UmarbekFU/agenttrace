"""
AgentTrace Demo: Multi-Agent Research Pipeline (v2)
=====================================================
Three pipelines that showcase v2 dashboard features:

  Pipeline 1 — sequential:  Orchestrator → Researcher → Writer → Reviewer
  Pipeline 2 — parallel:    Two researchers run concurrently, then Writer + Reviewer
  Pipeline 3 — error:       Reviewer fails (API rate limit), error card shown in UI

All pipelines emit prompt/response events on LLM spans so the LLM Inspector
shows real chat bubbles in the trace detail page.

No real LLM calls — uses time.sleep() with jitter for realistic timing.
Run after starting the backend: ./start.sh
"""

import sys
import time
import random
import threading

sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.dirname(__file__)))

from agenttrace import get_tracer

tracer = get_tracer("research-pipeline", backend_url="http://localhost:8000")


def jitter(base: float) -> float:
    return base + random.uniform(-base * 0.15, base * 0.25)


# ── Sample prompts & responses ─────────────────────────────────────────────────

SAMPLE_PROMPTS = {
    "synthesise": (
        "You are a research assistant. Given the following search results and article content, "
        "produce a concise research summary with key facts, relevant statistics, and main takeaways. "
        "Focus on accuracy and cite your sources.\n\nSearch results: {count} articles found.\n"
        "Top article excerpt: [content from web_search and fetch_url tools]"
    ),
    "write": (
        "You are a technical writer. Given the research summary below, write a well-structured "
        "article with an introduction, three body sections, and a conclusion. "
        "Target audience: software engineers. Length: ~650 words.\n\nResearch:\n{research}"
    ),
    "review": (
        "You are a senior editor. Review the article below for factual accuracy, clarity, "
        "and tone consistency. List any issues found and provide a revised version.\n\nArticle:\n{article}"
    ),
}

SAMPLE_RESPONSES = {
    "synthesise": (
        "## Research Summary\n\n"
        "Based on {count} sources retrieved, the key findings are:\n\n"
        "1. **Primary finding**: Recent advances show significant improvement in performance metrics.\n"
        "2. **Industry impact**: Adoption has grown 340% YoY according to industry reports.\n"
        "3. **Technical details**: Core algorithms leverage transformer architectures with novel attention mechanisms.\n\n"
        "**Confidence**: High. All claims corroborated by multiple sources."
    ),
    "write": (
        "# The Future Is Already Here\n\n"
        "In the past five years, few technologies have reshaped software engineering as profoundly as "
        "multi-agent AI systems. From automated code review to self-healing infrastructure, "
        "agents are no longer a research curiosity — they are production reality.\n\n"
        "## What Changed\n\nThe tipping point came with reliable tool use and improved context windows. "
        "Agents could finally complete multi-step tasks without losing the thread.\n\n"
        "## What It Means for Engineers\n\nThe role shifts from writing every line to orchestrating "
        "systems that write, test, and deploy code autonomously.\n\n"
        "## What Comes Next\n\nExpect agent-to-agent negotiation protocols and shared memory systems "
        "to become standard infrastructure by 2026.\n\n"
        "**Word count**: 648"
    ),
    "review": (
        "## Review Complete\n\n"
        "**Issues found**: {issues}\n\n"
        "1. Paragraph 3 claim lacks citation — added footnote.\n"
        "2. Tone shift in conclusion — smoothed to match intro.\n"
        "3. Technical jargon in section 2 — added brief explanation.\n\n"
        "**Verdict**: Approved with minor revisions applied above.\n"
        "**Quality score**: 8.7 / 10"
    ),
}


# ── Tool helpers ───────────────────────────────────────────────────────────────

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


def data_api_call(endpoint: str, trace_id: str, parent_span_id: str) -> dict:
    """Simulates an external API call that always fails — for the error demo."""
    with tracer.start_span("tool:data_api", trace_id=trace_id,
                           parent_span_id=parent_span_id, kind="tool") as span:
        span.set_attribute("endpoint", endpoint)
        time.sleep(jitter(0.1))
        try:
            raise ValueError("API rate limit exceeded: 429 Too Many Requests — retry after 60s")
        except ValueError as exc:
            span.add_event("exception", {"type": type(exc).__name__, "message": str(exc)})
            span.set_status("error", str(exc))
            raise


def llm_call(model: str, prompt_tokens: int, output_tokens: int,
             duration: float, trace_id: str, parent_span_id: str,
             prompt_content: str = "", response_content: str = "") -> str:
    with tracer.start_span(f"llm:{model}", trace_id=trace_id,
                           parent_span_id=parent_span_id, kind="llm") as span:
        span.set_attribute("model", model)
        span.set_attribute("tokens_input", prompt_tokens)
        if prompt_content:
            span.add_event("prompt", {"role": "user", "content": prompt_content})
        time.sleep(jitter(duration))
        span.set_attribute("tokens_output", output_tokens)
        span.set_attribute("cost_usd", round(
            (prompt_tokens * 0.000005 + output_tokens * 0.000015), 6
        ))
        if response_content:
            span.add_event("response", {"role": "assistant", "content": response_content})
    return f"[{model} output — {output_tokens} tokens]"


# ── Agents ─────────────────────────────────────────────────────────────────────

def researcher_agent(topic: str, trace_id: str, parent_id: str) -> str:
    with tracer.start_span("researcher-agent", trace_id=trace_id,
                           parent_span_id=parent_id, kind="agent") as span:
        span.set_attribute("agent.name", "researcher")
        span.set_attribute("model", "gpt-4o")
        span.set_attribute("topic", topic)

        span.add_event("reasoning", {
            "thought": f"I need to research '{topic}'. Let me break this into subtopics first."
        })

        search_result = web_search(topic, trace_id, span.span_id)
        span.add_event("reasoning", {
            "thought": f"Found {search_result['results']} results. Fetching the top article."
        })

        fetch_url(f"https://example.com/article-on-{topic.replace(' ', '-')[:30]}",
                  trace_id, span.span_id)

        count = search_result["results"]
        prompt  = SAMPLE_PROMPTS["synthesise"].format(count=count)
        response = SAMPLE_RESPONSES["synthesise"].format(count=count)

        span.add_event("tool_call", {"tool": "llm", "purpose": "synthesise research"})
        result = llm_call("gpt-4o", 450, 312, 1.2, trace_id, span.span_id,
                          prompt_content=prompt, response_content=response)

        span.set_attribute("summary_length", len(result))
        span.set_attribute("sources_used", count)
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

        prompt   = SAMPLE_PROMPTS["write"].format(research=research[:200] + "...")
        response = SAMPLE_RESPONSES["write"]
        article  = llm_call("gpt-4o", 800, 1200, 1.8, trace_id, span.span_id,
                             prompt_content=prompt, response_content=response)

        span.set_attribute("article_word_count", 650)
        span.set_attribute("sections", 5)
    return article


def reviewer_agent(article: str, trace_id: str, parent_id: str,
                   inject_error: bool = False) -> str:
    with tracer.start_span("reviewer-agent", trace_id=trace_id,
                           parent_span_id=parent_id, kind="agent") as span:
        span.set_attribute("agent.name", "reviewer")
        span.set_attribute("model", "gpt-4-turbo")
        span.set_attribute("article_length", len(article))

        span.add_event("reasoning", {
            "thought": "Checking factual accuracy, clarity, and tone consistency."
        })

        # First review pass
        prompt1  = SAMPLE_PROMPTS["review"].format(article=article[:200] + "...")
        issues   = random.randint(1, 3)
        response1 = SAMPLE_RESPONSES["review"].format(issues=issues)
        llm_call("gpt-4-turbo", 1300, 180, 0.9, trace_id, span.span_id,
                 prompt_content=prompt1, response_content=response1)

        if inject_error:
            # Simulate a tool failure mid-review
            span.add_event("reasoning", {
                "thought": "Fetching supplementary fact-check data from external API..."
            })
            try:
                data_api_call("/api/v2/fact-check", trace_id, span.span_id)
            except ValueError as exc:
                span.add_event("exception", {"type": type(exc).__name__, "message": str(exc)})
                span.set_status("error", f"Review failed: {exc}")
                raise RuntimeError(f"Reviewer could not complete: {exc}") from exc

        span.add_event("decision", {
            "action": "request_revision",
            "issues_found": issues,
            "types": "clarity, factual accuracy",
        })
        span.add_event("reasoning", {
            "thought": f"Found {issues} issues. Applying revisions now."
        })

        # Revision pass
        final = llm_call("gpt-4-turbo", 1500, 1250, 0.7, trace_id, span.span_id,
                         prompt_content="Apply the revisions identified above.",
                         response_content=response1)

        span.set_attribute("review_passed", True)
        span.set_attribute("revision_cycles", 1)
        span.set_attribute("issues_resolved", issues)
    return final


# ── Pipelines ──────────────────────────────────────────────────────────────────

def run_sequential_pipeline(topic: str) -> None:
    """Standard pipeline: Orchestrator → Researcher → Writer → Reviewer."""
    print(f"\n{'='*55}")
    print(f"  Pipeline 1 — sequential: \"{topic}\"")
    print(f"{'='*55}")

    with tracer.start_trace("research-pipeline") as trace:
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
            reviewer_agent(article, trace.trace_id, orch.span_id)

            orch.set_attribute("pipeline_completed", True)

    time.sleep(0.3)


def run_parallel_pipeline(topic_a: str, topic_b: str) -> None:
    """Parallel pipeline: two researchers run concurrently, showing overlapping spans."""
    print(f"\n{'='*55}")
    print(f"  Pipeline 2 — parallel researchers")
    print(f"  Topic A: \"{topic_a}\"")
    print(f"  Topic B: \"{topic_b}\"")
    print(f"{'='*55}")

    with tracer.start_trace("parallel-research-pipeline") as trace:
        print(f"  Trace ID : {trace.trace_id}")
        print(f"  Dashboard: http://localhost:8001/trace.html?id={trace.trace_id}\n")

        with tracer.start_span("orchestrator", trace_id=trace.trace_id, kind="agent") as orch:
            orch.set_attribute("agent.name", "orchestrator")
            orch.set_attribute("strategy", "parallel-research")
            orch.set_attribute("topics", [topic_a, topic_b])
            orch.add_event("reasoning", {
                "thought": "Two topics can be researched in parallel — spawning concurrent agents."
            })

            results: dict = {}

            def run_researcher_thread(topic: str, key: str) -> None:
                results[key] = researcher_agent(topic, trace.trace_id, orch.span_id)

            print("  Spawning parallel researcher threads...")
            t1 = threading.Thread(target=run_researcher_thread, args=(topic_a, "a"))
            t2 = threading.Thread(target=run_researcher_thread, args=(topic_b, "b"))
            t1.start(); t2.start()
            t1.join();  t2.join()
            print("  Both researchers done. Merging results...")

            combined_research = (results.get("a", "") + "\n\n" + results.get("b", "")).strip()

            print("  Writer agent running...")
            article = writer_agent(combined_research, f"{topic_a} & {topic_b}",
                                   trace.trace_id, orch.span_id)

            print("  Reviewer agent running...")
            reviewer_agent(article, trace.trace_id, orch.span_id)

            orch.set_attribute("pipeline_completed", True)

    time.sleep(0.3)


def run_error_pipeline(topic: str) -> None:
    """Error pipeline: Reviewer fails due to an external API error."""
    print(f"\n{'='*55}")
    print(f"  Pipeline 3 — error scenario: \"{topic}\"")
    print(f"{'='*55}")

    with tracer.start_trace("research-pipeline-with-error") as trace:
        print(f"  Trace ID : {trace.trace_id}")
        print(f"  Dashboard: http://localhost:8001/trace.html?id={trace.trace_id}\n")

        with tracer.start_span("orchestrator", trace_id=trace.trace_id, kind="agent") as orch:
            orch.set_attribute("agent.name", "orchestrator")
            orch.set_attribute("topic", topic)

            print("  [1/3] Researcher agent running...")
            research = researcher_agent(topic, trace.trace_id, orch.span_id)

            print("  [2/3] Writer agent running...")
            article  = writer_agent(research, topic, trace.trace_id, orch.span_id)

            print("  [3/3] Reviewer agent running... (will fail)")
            try:
                reviewer_agent(article, trace.trace_id, orch.span_id, inject_error=True)
            except RuntimeError as exc:
                orch.add_event("exception", {
                    "type": "RuntimeError",
                    "message": str(exc),
                })
                orch.set_status("error", str(exc))
                print(f"  Pipeline failed: {exc}")

    time.sleep(0.3)


# ── Entry point ────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    run_sequential_pipeline("quantum computing breakthroughs 2025")
    run_parallel_pipeline(
        "impact of multi-agent AI on software engineering",
        "open-source LLM landscape 2025",
    )
    run_error_pipeline("impact of AI on jobs")

    print("\nFlushing remaining spans to backend...")
    tracer.flush(timeout=5.0)

    print("\nAll done!")
    print("Open the dashboard: http://localhost:8001")
