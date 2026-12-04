# Word Hunt: Solver and Board Generator

## Goal
A single-player word game on a 4 x 4 letter grid. Solo project, built in one night.
Use plain HTML, CSS and JavaScript. No frameworks, no backend.

## Files
- index.html
- style.css
- solver.js (word list, trie, search, scoring, board generator)
- game.js (screen, input, timer)
- words.txt (ENABLE word list, one word per line)

## Rules
- A word moves between touching squares, including diagonals.
- A square cannot be used twice in one word.
- Minimum length is 3 letters.
- Each word counts once.
- Points by length: 3-4 = 1, 5 = 2, 6 = 3, 7 = 5, 8 or more = 11.
- Each square holds one letter.

## Solver
- Load words.txt with fetch and build a trie. Convert to lowercase and trim lines.
- Run depth-first search from all 16 squares.
- Stop a path when no word starts with those letters.
- Return each found word once, with one path of square positions.

## Board generator
- Pick 16 letters at random, weighted by English letter frequency.
- Solve the board. Keep it only if it has enough words.
- Minimum words: Easy 150, Medium 100, Hard 50.
- Stop after 500 attempts and show the best board found.

## Game
1. Player picks a difficulty and clicks New Game.
2. A 3 minute timer starts.
3. Player types a word and presses Enter.
4. Show a message: accepted, already found, too short, not in word list, or not on this board.
5. Show the score and the list of found words.
6. When time ends, or on Give Up, show all words, longest first, with missed words marked.
7. Clicking a word in that list highlights its path on the grid.

## Design
Clean, colourful, large letter tiles. Must work on a phone screen.

## Build order
1. Page layout with a fixed sample board
2. Word list loading and solver
3. Random board generator with difficulty
4. Typing, scoring and timer
5. Results screen and path highlighting
6. Design polish and README

## Not included
Logins, database, multiplayer.
