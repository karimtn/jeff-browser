#!/usr/bin/env python3
"""One-shot Jeff decision helper for LocalBackend.

Reads JSON on stdin:
  {
    "model_path": "models/Jeff-Gemma4-E2B",
    "state": {"task": "...", "url": "...", "title": "...", "content": "..."},
    "labels": {"search_web": "Run a web search for ...", ...}
  }
Prints a JSON object mapping each label key to its probability.

Setup (once):
  pip install transformers torch
  hf download mstrasser/Jeff-Qwen3.5-0.8B --local-dir models/Jeff-Qwen3.5-0.8B
"""
import json
import sys
import time

import torch
from transformers import pipeline

BACKENDS = {
    "models/Jeff-Gemma4-E2B": "zero-shot-classification",
    "models/Jeff-Qwen3.5-0.8B": "zero-shot-classification",
}
_loaded = {}
_pipes = {}


def load(model_path):
    if model_path not in _pipes:
        device = 0 if torch.cuda.is_available() else -1
        _pipes[model_path] = pipeline(
            "zero-shot-classification",
            model=model_path,
            device=device,
        )
    return _pipes[model_path]


def main():
    req = json.load(sys.stdin)
    pipe = load(req["model_path"])
    state = req["state"]
    labels = req["labels"]
    text = (
        f"Task: {state.get('task', '')} | Page: {state.get('title', '')} "
        f"| URL: {state.get('url', '')} | Content: {state.get('content', '')}"
    )
    start = time.time()
    result = pipe(text, candidate_labels=list(labels.values()))
    prob_map = dict(zip(result["labels"], result["scores"]))
    out = {key: prob_map[label] for key, label in labels.items()}
    json.dump({"scores": out, "ms": (time.time() - start) * 1000}, sys.stdout)


if __name__ == "__main__":
    main()