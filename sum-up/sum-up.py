"""Summarizes a text file with the AI you already have.

    pip install "anyowl @ git+https://github.com/limulidae/AnyOwl#subdirectory=clients/python"
    python sum-up.py notes.txt
"""

import sys

import anyowl

ai = anyowl.connect(app="Sum up", about="Sums up text files you give it")
with open(sys.argv[1], encoding="utf-8") as f:
    for words in ai.stream(f.read(), system="Sum up the text in three short sentences, in its own language."):
        print(words, end="", flush=True)
print()
