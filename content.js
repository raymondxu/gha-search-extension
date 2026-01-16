(function () {
  'use strict';

  // ==========================================================================
  // Constants
  // ==========================================================================

  const CACHE_KEY = 'gha-search-workflow-cache';
  const FUSE_OPTIONS = {
    keys: ['name'],
    threshold: 0.1,
    includeScore: true,
    ignoreLocation: true
  };

  // ==========================================================================
  // State
  // ==========================================================================

  let fuse = null;
  let workflows = [];
  let workflowElements = new Map();
  let searchContainer = null;
  let domObserver = null;
  let initialized = false;
  let currentRepoKey = null;
  let lastInitializedUrl = null;
  let navigationTimeout = null;
  let lastUrl = location.href;

  // ==========================================================================
  // Cache
  // ==========================================================================

  function getCache() {
    try {
      const data = sessionStorage.getItem(CACHE_KEY);
      return data ? JSON.parse(data) : {};
    } catch {
      return {};
    }
  }

  function setCache(repoKey, workflowData) {
    try {
      const cache = getCache();
      cache[repoKey] = workflowData;
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch {
      // sessionStorage might be full or disabled
    }
  }

  function getCachedWorkflows(repoKey) {
    return getCache()[repoKey] || null;
  }

  // ==========================================================================
  // URL Parsing
  // ==========================================================================

  function parseRepoFromUrl() {
    const match = window.location.pathname.match(/^\/([^/]+)\/([^/]+)\/actions/);
    return match ? { owner: match[1], repo: match[2] } : null;
  }

  function isActionsPage() {
    return location.pathname.includes('/actions');
  }

  // ==========================================================================
  // DOM Queries
  // ==========================================================================

  function getWorkflowListContainer() {
    const selectors = [
      'nav[aria-label="Workflows"] ul',
      'nav[aria-label="Workflows"]',
      '[data-target="action-list.list"]',
      '.ActionListWrap ul',
      '.ActionListWrap'
    ];

    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (element) {
        const ul = element.tagName === 'UL' ? element : element.querySelector('ul');
        return ul || element;
      }
    }

    const headers = document.querySelectorAll('h2, h3');
    for (const header of headers) {
      if (header.textContent.toLowerCase().includes('workflow')) {
        const nav = header.closest('nav');
        if (nav) {
          const ul = nav.querySelector('ul');
          if (ul) return ul;
        }
      }
    }

    return null;
  }

  function getNavContainer() {
    const ul = getWorkflowListContainer();
    if (!ul) return null;
    return ul.closest('nav') || ul.parentElement;
  }

  function findShowMoreButton() {
    const selectors = [
      'button[data-target="action-list.showMoreButton"]',
      '[data-target="action-list.showMoreButton"]',
      'button.ActionList-item--hasSubItem',
      '.ActionListWrap button:not([hidden])'
    ];

    for (const selector of selectors) {
      const buttons = document.querySelectorAll(selector);
      for (const btn of buttons) {
        const text = btn.textContent.toLowerCase();
        if (text.includes('more') || text.includes('show')) {
          return btn;
        }
      }
    }

    for (const btn of document.querySelectorAll('button')) {
      const text = btn.textContent.toLowerCase();
      if ((text.includes('more workflow') || text.includes('show more')) && !btn.hidden) {
        return btn;
      }
    }

    return null;
  }

  function getWorkflowName(link) {
    const nameSpan = link.querySelector('.ActionListItem-label') ||
                     link.querySelector('[class*="label"]') ||
                     link;
    return nameSpan.textContent.trim();
  }

  // ==========================================================================
  // DOM Collection
  // ==========================================================================

  function collectWorkflowsFromDom() {
    const container = getWorkflowListContainer();
    if (!container) return [];

    workflowElements.clear();
    const domWorkflows = [];

    container.querySelectorAll('li').forEach((item) => {
      const link = item.querySelector('a');
      if (!link) return;

      const name = getWorkflowName(link);
      if (name && name.toLowerCase() !== 'all workflows') {
        domWorkflows.push({
          name,
          href: link.getAttribute('href'),
          element: item
        });
        workflowElements.set(name.toLowerCase(), item);
      }
    });

    return domWorkflows;
  }

  // ==========================================================================
  // DOM Creation
  // ==========================================================================

  function createWorkflowListItem(workflow) {
    const li = document.createElement('li');
    li.className = 'ActionListItem';

    const a = document.createElement('a');
    a.className = 'ActionListContent';
    a.href = workflow.href;

    const span = document.createElement('span');
    span.className = 'ActionListItem-label';
    span.textContent = workflow.name;

    a.appendChild(span);
    li.appendChild(a);
    return li;
  }

  function createSearchInput() {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'gha-search-input';
    input.placeholder = 'Search workflows...';
    input.setAttribute('aria-label', 'Search workflows');

    input.addEventListener('input', handleSearch);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        input.value = '';
        handleSearch({ target: input });
        input.blur();
      }
    });

    return input;
  }

  // ==========================================================================
  // DOM Injection
  // ==========================================================================

  function injectMissingWorkflows(cachedWorkflows) {
    const container = getWorkflowListContainer();
    if (!container) return;

    const existingNames = new Set();
    container.querySelectorAll('li a').forEach(link => {
      const name = getWorkflowName(link).toLowerCase();
      if (name) existingNames.add(name);
    });

    for (const workflow of cachedWorkflows) {
      if (workflow.href && !existingNames.has(workflow.name.toLowerCase())) {
        const li = createWorkflowListItem(workflow);
        container.appendChild(li);
        workflowElements.set(workflow.name.toLowerCase(), li);
      }
    }
  }

  function injectSearchUI() {
    const navContainer = getNavContainer();
    if (!navContainer) return false;

    const existingSearch = document.querySelector('.gha-search-container');
    if (existingSearch) existingSearch.remove();

    if (searchContainer) searchContainer.remove();

    searchContainer = document.createElement('div');
    searchContainer.className = 'gha-search-container';
    searchContainer.appendChild(createSearchInput());

    const h2 = navContainer.querySelector('h2');
    if (h2) {
      h2.insertAdjacentElement('afterend', searchContainer);
    } else {
      navContainer.insertBefore(searchContainer, navContainer.firstChild);
    }

    return true;
  }

  // ==========================================================================
  // Search
  // ==========================================================================

  function initializeFuse(workflowList) {
    workflows = workflowList;
    fuse = workflows.length > 0 ? new Fuse(workflows, FUSE_OPTIONS) : null;
  }

  function handleSearch(event) {
    const query = event.target.value.trim();

    workflowElements.forEach((element) => {
      element.classList.remove('gha-workflow-hidden');
    });

    removeNoResultsMessage();

    if (!query) return;

    if (!fuse || workflows.length === 0) {
      filterBySimpleMatch(query);
      return;
    }

    const results = fuse.search(query);
    const matchedNames = new Set(results.map(r => r.item.name.toLowerCase()));

    let visibleCount = 0;
    workflowElements.forEach((element, name) => {
      if (matchedNames.has(name)) {
        visibleCount++;
      } else {
        element.classList.add('gha-workflow-hidden');
      }
    });

    if (visibleCount === 0) showNoResultsMessage();
  }

  function filterBySimpleMatch(query) {
    const lowerQuery = query.toLowerCase();
    let visibleCount = 0;

    workflowElements.forEach((element, name) => {
      if (name.includes(lowerQuery)) {
        visibleCount++;
      } else {
        element.classList.add('gha-workflow-hidden');
      }
    });

    if (visibleCount === 0) showNoResultsMessage();
  }

  function showNoResultsMessage() {
    const container = getWorkflowListContainer();
    if (container) {
      const msg = document.createElement('li');
      msg.className = 'gha-no-results';
      msg.textContent = 'No matching workflows';
      container.appendChild(msg);
    }
  }

  function removeNoResultsMessage() {
    document.querySelector('.gha-no-results')?.remove();
  }

  // ==========================================================================
  // Workflow Loading
  // ==========================================================================

  function expandAllWorkflows() {
    return new Promise((resolve) => {
      let attempts = 0;
      const maxAttempts = 50;

      const clickShowMore = () => {
        if (attempts++ > maxAttempts) {
          resolve();
          return;
        }

        const btn = findShowMoreButton();
        const isVisible = btn && !btn.hidden && btn.offsetParent !== null;

        if (isVisible) {
          btn.click();
          setTimeout(clickShowMore, 350);
        } else {
          setTimeout(() => {
            const retryBtn = findShowMoreButton();
            if (retryBtn && !retryBtn.hidden && retryBtn.offsetParent !== null) {
              clickShowMore();
            } else {
              resolve();
            }
          }, 200);
        }
      };

      clickShowMore();
    });
  }

  function mapCachedWorkflowsToDom(cachedWorkflows) {
    const container = getWorkflowListContainer();
    if (!container) return cachedWorkflows;

    injectMissingWorkflows(cachedWorkflows);

    workflowElements.clear();
    container.querySelectorAll('li').forEach((item) => {
      const link = item.querySelector('a');
      if (link) {
        const name = getWorkflowName(link);
        if (name && name.toLowerCase() !== 'all workflows') {
          workflowElements.set(name.toLowerCase(), item);
        }
      }
    });

    return cachedWorkflows.map(w => ({
      ...w,
      element: workflowElements.get(w.name.toLowerCase())
    }));
  }

  function scrollSidebarToTop() {
    const navContainer = getNavContainer();
    if (!navContainer) return;

    navContainer.scrollTop = 0;

    const scrollableParent = navContainer.closest('[style*="overflow"]') ||
                             navContainer.closest('.overflow-auto') ||
                             navContainer.closest('[class*="overflow"]');
    if (scrollableParent) {
      scrollableParent.scrollTop = 0;
    }
  }

  // ==========================================================================
  // DOM Observer
  // ==========================================================================

  function observeDomChanges() {
    const container = getWorkflowListContainer();
    if (!container || domObserver) return;

    domObserver = new MutationObserver((mutations) => {
      const hasNewListItems = mutations.some(mutation =>
        mutation.type === 'childList' &&
        Array.from(mutation.addedNodes).some(
          node => node.nodeType === Node.ELEMENT_NODE && node.tagName === 'LI'
        )
      );

      if (hasNewListItems) {
        const domWorkflows = collectWorkflowsFromDom();
        if (domWorkflows.length !== workflows.length) {
          initializeFuse(domWorkflows);

          const input = document.querySelector('.gha-search-input');
          if (input?.value) {
            handleSearch({ target: input });
          }
        }
      }
    });

    domObserver.observe(container, { childList: true, subtree: true });
  }

  // ==========================================================================
  // Initialization
  // ==========================================================================

  async function initialize() {
    if (initialized) return;

    const repoInfo = parseRepoFromUrl();
    if (!repoInfo) return;

    const container = getWorkflowListContainer();
    if (!container) {
      setTimeout(initialize, 500);
      return;
    }

    initialized = true;
    currentRepoKey = `${repoInfo.owner}/${repoInfo.repo}`;

    if (!injectSearchUI()) {
      initialized = false;
      return;
    }

    const cachedWorkflows = getCachedWorkflows(currentRepoKey);

    if (cachedWorkflows?.length > 0) {
      const mappedWorkflows = mapCachedWorkflowsToDom(cachedWorkflows);
      initializeFuse(mappedWorkflows);
    } else {
      await expandAllWorkflows();

      const domWorkflows = collectWorkflowsFromDom();
      initializeFuse(domWorkflows);
      setCache(currentRepoKey, domWorkflows.map(w => ({ name: w.name, href: w.href })));

      scrollSidebarToTop();
    }

    observeDomChanges();

    document.querySelector('.gha-search-input')?.focus();
  }

  function cleanup() {
    initialized = false;
    workflows = [];
    workflowElements.clear();
    fuse = null;

    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }

    if (searchContainer) {
      searchContainer.remove();
      searchContainer = null;
    }

    removeNoResultsMessage();
  }

  // ==========================================================================
  // Navigation
  // ==========================================================================

  function handleNavigation() {
    const currentUrl = location.href;

    if (currentUrl === lastInitializedUrl && initialized) return;

    if (navigationTimeout) clearTimeout(navigationTimeout);

    navigationTimeout = setTimeout(() => {
      if (currentUrl !== lastInitializedUrl || !initialized) {
        cleanup();
        lastInitializedUrl = location.href;
        initialize();
      }
    }, 50);
  }

  // ==========================================================================
  // Bootstrap
  // ==========================================================================

  document.addEventListener('turbo:load', handleNavigation);
  document.addEventListener('turbo:render', handleNavigation);
  document.addEventListener('pjax:end', handleNavigation);

  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      if (isActionsPage()) {
        handleNavigation();
      }
    }
  }).observe(document, { subtree: true, childList: true });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      if (isActionsPage()) {
        lastInitializedUrl = location.href;
        initialize();
      }
    });
  } else if (isActionsPage()) {
    lastInitializedUrl = location.href;
    initialize();
  }
})();
