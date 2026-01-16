# GitHub Actions Workflow Search

A Chrome extension that adds fuzzy search to the GitHub Actions workflow sidebar.

## Features

- Fuzzy search input above the workflow list
- Automatically loads all workflows (expands "Show more" pagination)
- Caches workflow list per repo for the browser session
- Works with GitHub's SPA navigation

## Install

1. Clone or download this repository
2. Open `chrome://extensions/`
3. Enable **Developer mode** (toggle in top right)
4. Click **Load unpacked**
5. Select the `github-actions-search` directory

## Usage

Navigate to any GitHub repository's Actions tab. The search input appears above the workflow list in the left sidebar.

- Type to filter workflows
- Press `Escape` to clear the search
- Cache persists until you close the tab

## Files

```
github-actions-search/
├── manifest.json   # Extension manifest (V3)
├── content.js      # Main script
├── styles.css      # Search input styling
└── lib/
    └── fuse.min.js # Fuse.js fuzzy search library
```
