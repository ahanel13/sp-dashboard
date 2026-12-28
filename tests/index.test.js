import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, symlinkSync, rmSync } from 'fs';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';

// Load the generated HTML content for the test environment
// file moved into the sp-dashboard subdirectory
const html = readFileSync(resolve(__dirname, '../sp-dashboard/index.html'), 'utf8');

const toLocalDate = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

describe('Date Range Reporter UI', () => {
  let scriptContent;

  beforeEach(() => {
    // Reset the DOM and clear any persisted localStorage state between tests
    localStorage.clear();
    document.documentElement.innerHTML = html;

    // In a JSDOM environment, we need to manually execute the script 
    // because JSDOM doesn't run script tags automatically by default in Vitest
    const scriptElement = Array.from(document.querySelectorAll('script'))
      .find(s => !s.src && s.textContent.includes('processData'));
    
    if (scriptElement) {
      // Execute the plugin logic in the global window context
      const runScript = new Function(scriptElement.textContent);
      runScript.call(window);
    }
  });

  describe('Responsive layout (issue #25)', () => {
    it('has no visible page header and keeps the Period controls in the tab bar', () => {
      expect(document.querySelector('header')).toBeNull();
      // The title stays for assistive tech, but must not repeat the first tab on screen.
      expect(document.querySelector('h1').classList.contains('sr-only')).toBe(true);
      const tools = document.querySelector('.tabs .tab-tools');
      for (const id of ['date-preset', 'custom-date-container', 'weekday-picker-container', 'settings-btn', 'share-btn']) {
        expect(tools.querySelector('#' + id)).not.toBeNull();
      }
    });

    it('sizes bars as a fraction of the chart, so the chart height can come from CSS', () => {
      const today = toLocalDate(new Date());
      document.getElementById('date-preset').value = 'today';
      document.getElementById('bar-chart-select').value = 'time';
      window.processData([{ id: 't', projectId: 'p', timeSpentOnDay: { [today]: 3600000 } }], [{ id: 'p', title: 'P' }]);
      const bar = document.querySelector('#bar-chart-container .bar');
      expect(bar.style.height).toMatch(/%$/);
      document.querySelectorAll('.y-grid-line, .y-axis-label').forEach(el => {
        expect(el.style.bottom).toContain('100%');
      });
    });
  });

  describe('Breakdown period total', () => {
    const selectRange = (from, to) => {
      document.getElementById('date-preset').value = 'custom';
      document.getElementById('date-from').value = from;
      document.getElementById('date-to').value = to;
      document.getElementById('pie-chart-select').value = 'time';
    };
    const totalValue = () => document.querySelector('.pie-total-value').textContent;

    it('updates the total with the selected range and does not double count tags or subtasks', () => {
      const tasks = [
        { id: 'parent', projectId: 'p', tagIds: ['a', 'b'], timeSpentOnDay: {
          '2026-10-01': 5400000, '2026-10-02': 3600000, '2026-09-30': 7200000
        } },
        { id: 'child', parentId: 'parent', projectId: 'p', timeSpentOnDay: { '2026-10-01': 1800000 } }
      ];
      const projects = [{ id: 'p', title: 'Study' }];
      selectRange('2026-10-01', '2026-10-02');
      window.processData(tasks, projects);
      expect(totalValue()).toBe('2h 30m');

      // Tag view still shows the deduplicated period total, and the overlap note
      // that main added is kept alongside it.
      document.getElementById('pie-dim-tag').click();
      expect(totalValue()).toBe('2h 30m');
      expect(document.getElementById('pie-legend-container').textContent).toContain('several tags');

      selectRange('2026-10-01', '2026-10-01');
      window.processData(tasks, projects);
      expect(totalValue()).toBe('1h 30m');

      document.getElementById('pie-chart-select').value = 'completed';
      window.updatePieChart();
      expect(document.getElementById('pie-total')).toBeNull();
    });

    it('shows zero for an empty range and respects time formatting', () => {
      selectRange('2026-10-01', '2026-10-01');
      window.processData([], []);
      expect(totalValue()).toBe('0h 0m');
      expect(document.querySelector('.pie-total-label').textContent).toBe('Period total');
      window.setSetting('timeFormat', 'minutes');
      expect(totalValue()).toBe('0m');
    });

    it('replaces a non-zero total with zero when the range becomes empty', () => {
      const tasks = [{ id: 'one', projectId: 'p', timeSpentOnDay: { '2026-10-01': 9000000 } }];
      selectRange('2026-10-01', '2026-10-01');
      window.processData(tasks, [{ id: 'p', title: 'Study' }]);
      expect(totalValue()).toBe('2h 30m');

      window.processData([], []);
      expect(document.querySelectorAll('#pie-total').length).toBe(1);
      expect(totalValue()).toBe('0h 0m');
    });
  });

  describe('Utility Functions', () => {
    it('should correctly format time in milliseconds to hours and minutes', () => {
      // Testing the formatTime function defined in the script
      expect(window.formatTime(3600000)).toBe('1h 0m');
      expect(window.formatTime(9000000)).toBe('2h 30m');
      expect(window.formatTime(0)).toBe('0h 0m');
    });

    it('should format date strings to short readable format', () => {
      expect(window.formatDateShort('2026-02-22')).toBe('Feb 22, 2026');
    });

    it('should generate an array of dates within a range', () => {
      const range = window.getDatesInRange('2026-02-20', '2026-02-22');
      expect(range).toEqual(['2026-02-20', '2026-02-21', '2026-02-22']);
    });

    it('getDatesInRange should tolerate full ISO timestamps as inputs', () => {
      const range = window.getDatesInRange('2026-02-20T10:00:00Z', '2026-02-22T10:00:00Z');
      expect(range).toEqual(['2026-02-20', '2026-02-21', '2026-02-22']);
    });

    it('getDueBounds dueEnd should be end-of-day (DST-safe calculation)', () => {
      const { dueStart, dueEnd } = window.getDueBounds({ dueDay: '2026-03-28' });
      expect(dueStart).not.toBeNull();
      expect(dueEnd).toBeGreaterThan(dueStart);
      expect(dueEnd - dueStart).toBeGreaterThanOrEqual(82800000); // at least 23h
      expect(dueEnd - dueStart).toBeLessThanOrEqual(90000000);    // at most 25h
    });

    it('getDueBounds should handle a full ISO timestamp in dueDay', () => {
      const { dueStart, dueEnd } = window.getDueBounds({ dueDay: '2026-02-20T10:00:00Z' });
      expect(dueStart).not.toBeNull();
      expect(dueEnd).not.toBeNull();
      // dueStart should parse to 2026-02-20 local midnight
      expect(toLocalDate(new Date(dueStart))).toBe('2026-02-20');
    });

    it('month preset should cover the full previous calendar month', () => {
      // March 15, 2026 at noon — month preset should show Mar 1–15 (current month, day 1 to today)
      vi.useFakeTimers({ now: new Date('2026-03-15T12:00:00').getTime() });
      // The range diagnostic goes through debugLog, which is off by default.
      window.setSetting('debugLogging', true);
      const consoleSpy = vi.spyOn(console, 'log');
      const presetSelect = document.getElementById('date-preset');
      presetSelect.value = 'month';
      presetSelect.dispatchEvent(new Event('change'));
      window.processData([], []);
      vi.useRealTimers();
      const rangeLog = consoleSpy.mock.calls.find(args => String(args[0]).includes('computed date range'));
      expect(rangeLog).toBeDefined();
      expect(rangeLog[1]).toBe('2026-03-01'); // 1st of current month
      expect(rangeLog[2]).toBe('2026-03-15'); // today
      consoleSpy.mockRestore();
      window.setSetting('debugLogging', false);
    });
  });

  describe('Dashboard State Updates', () => {
    it('should calculate metrics correctly and update stat cards', () => {
      const mockTasks = [
        {
          id: 't1',
          parentId: null,
          title: 'Task 1',
          isDone: true,
          doneOn: new Date().getTime(),
          timeSpentOnDay: { [toLocalDate(new Date())]: 7200000 } // 2h
        },
        {
          id: 't2',
          parentId: null,
          title: 'Task 2',
          isDone: false,
          timeSpentOnDay: { [toLocalDate(new Date())]: 3600000 } // 1h
        }
      ];
      const mockProjects = [{ id: 'p1', title: 'Test Project' }];

      // Manually trigger the processing logic
      window.processData(mockTasks, mockProjects);

      // Verify UI elements updated
      expect(document.getElementById('stat-time').innerText).toBe('3h 0m');
      expect(document.getElementById('stat-tasks').innerText).toBe('1');
      expect(document.getElementById('stat-tasks-total').innerText).toContain('2 total');
      
      // Verify progress bar calculation (50%)
      const progressFill = document.getElementById('stat-tasks-progress');
      expect(progressFill.style.width).toBe('50%');
    });

    it('should honor dueDay provided initially', () => {
      const now = Date.now();
      const dueStr = toLocalDate(new Date(now - 86400000));
      const task = {
        id: 't-initial',
        parentId: null,
        title: 'Initial Overdue',
        isDone: false,
        dueDay: dueStr,
        timeSpentOnDay: {}
      };
      window.processData([task], []);
      expect(document.getElementById('stat-overdue').innerText).toBe('1');
      // overdue task with no time goes to the separate overdue section
      const row = document.querySelector('#overdue-table-body tr');
      expect(row.textContent).toContain('Initial Overdue');
    });

    it('should pick up overdue when dueDay is added later', () => {
      const now = Date.now();
      const task = {
        id: 't-late',
        parentId: null,
        title: 'Late Task',
        isDone: false,
        // start without dueDay
        timeSpentOnDay: {}
      };
      const tasks = [ task ];

      // initial run: no overdue
      window.processData(tasks, []);
      expect(document.getElementById('stat-overdue').innerText).toBe('0');

      // add dueDay yesterday and trigger again
      task.dueDay = toLocalDate(new Date(now - 86400000));
      window.processData(tasks, []);
      expect(document.getElementById('stat-overdue').innerText).toBe('1');
    });

    it('should not mark a task overdue/late if dueDay is added on the same day after completion', () => {
      const now = Date.now();
      const task = {
        id: 't-add-today',
        parentId: null,
        title: 'Added Today',
        isDone: true,
        doneOn: now,
        timeSpentOnDay: {}
      };
      const tasks = [ task ];
      // initial run: no dueDay -> not overdue
      window.processData(tasks, []);
      expect(document.getElementById('stat-overdue').innerText).toBe('0');
      expect(document.getElementById('stat-late').innerText).toBe('0');

      // now add dueDay equal to today
      task.dueDay = toLocalDate(new Date(now));
      window.processData(tasks, []);
      expect(document.getElementById('stat-overdue').innerText).toBe('0');
      expect(document.getElementById('stat-late').innerText).toBe('0');
    });

    it('should count a task done after its due day as overdue and late', () => {
      const now = Date.now();
      const due = new Date(now - 86400000); // yesterday
      const task = {
        id: 't-done-late',
        parentId: null,
        title: 'Done Late',
        isDone: true,
        doneOn: now,
        dueDay: toLocalDate(due),
        timeSpentOnDay: {}
      };
      window.processData([task], []);
      expect(document.getElementById('stat-overdue').innerText).toBe('1');
      expect(document.getElementById('stat-late').innerText).toBe('1');
      // late task with no time goes to the separate overdue section
      const row = document.querySelector('#overdue-table-body tr');
      expect(row.textContent).toContain('Done Late');
    });

    // new tests covering dueDay/empy status
    it('should handle a task without dueDay by not marking it overdue', () => {
      const now = Date.now();
      const task = {
        id: 't-no-due',
        parentId: null,
        title: 'No Due Date',
        isDone: false,
        timeSpentOnDay: {}
      };
      window.processData([task], []);
      expect(document.getElementById('stat-overdue').innerText).toBe('0');
      // task has no time entries so it shouldn't contribute to completed/tasks stats
      expect(document.getElementById('stat-tasks').innerText).toBe('0');
    });

    it('should not mark a task due today as late if completed same day', () => {
      const now = Date.now();
      const todayStr = toLocalDate(new Date(now));
      const task = {
        id: 't-due-today',
        parentId: null,
        title: 'Due Today',
        isDone: true,
        doneOn: now,
        dueDay: todayStr,
        timeSpentOnDay: {}
      };
      window.processData([task], []);
      expect(document.getElementById('stat-late').innerText).toBe('0');
      // row should appear in detail list despite zero time
      const row = document.querySelector('#details-table-body tr');
      expect(row.textContent).toContain('Due Today');
      // ensure totals include the completed task
      expect(document.getElementById('stat-tasks').innerText).toBe('1');
      expect(document.getElementById('stat-tasks-total').innerText).toContain('1 total');
    });

    it('should count a completed subtask in total tasks', () => {
      const now = Date.now();
      const sub = {
        id: 'sub1',
        parentId: 'parent',
        title: 'subtask done',
        isDone: true,
        doneOn: now,
        dueDay: toLocalDate(new Date(now)),
        timeSpentOnDay: {}
      };
      window.processData([sub], []);
      expect(document.getElementById('stat-tasks').innerText).toBe('1');
      expect(document.getElementById('stat-tasks-total').innerText).toContain('1 total');
    });

    it('should count tasks due today in totalTasks denominator even with no time logged', () => {
      const todayStr = toLocalDate(new Date());
      const taskDueToday = {
        id: 't-due-no-time',
        parentId: null,
        title: 'Due Today No Time',
        isDone: false,
        dueDay: todayStr,
        timeSpentOnDay: {}
      };
      window.processData([taskDueToday], []);
      // Task is due today so it should appear in the denominator
      expect(document.getElementById('stat-tasks-total').innerText).toContain('1 total');
      // Not completed, so numerator stays 0
      expect(document.getElementById('stat-tasks').innerText).toBe('0');
    });

    it('should include currentSessionTime in totalTimeSpent and bar chart when today is in range', () => {
      const todayStr = toLocalDate(new Date());
      const activeTask = {
        id: 't-active',
        parentId: null,
        title: 'Active Task',
        isDone: false,
        timeSpentOnDay: { [todayStr]: 3600000 /* 1h committed */ },
        currentSessionTime: 1800000 /* 30m in-progress */
      };
      window.processData([activeTask], []);
      // stat-time should reflect 1.5h total (committed + in-progress)
      expect(document.getElementById('stat-time').innerText).toBe('1h 30m');
    });

    it('should include currentSessionTime even when no committed time for today', () => {
      const todayStr = toLocalDate(new Date());
      const activeTask = {
        id: 't-active-only',
        parentId: null,
        title: 'Just Started',
        isDone: false,
        timeSpentOnDay: {},
        currentSessionTime: 900000 /* 15m in-progress */
      };
      window.processData([activeTask], []);
      expect(document.getElementById('stat-time').innerText).toBe('0h 15m');
    });

    it('should deduplicate tasks that appear in both active and archived lists', () => {
      const now = Date.now();
      const doneTask = {
        id: 'task1',
        parentId: null,
        title: 'Done Task',
        isDone: true,
        doneOn: now,
        dueDay: toLocalDate(new Date(now)),
        timeSpentOnDay: {}
      };
      // Simulate what happens when pullDataFromSP combines activeTasks and archivedTasks
      // The same task appears in both lists (which can happen with completed tasks)
      const activeTasks = [doneTask];
      const archivedTasks = [doneTask];
      
      // Deduplicate using Map (same logic as in pullDataFromSP)
      const taskMap = new Map();
      archivedTasks.forEach(task => taskMap.set(task.id, task));
      activeTasks.forEach(task => taskMap.set(task.id, task));
      const deduplicatedTasks = Array.from(taskMap.values());
      
      // Should have only 1 unique task, not 2
      expect(deduplicatedTasks.length).toBe(1);
      
      // Process the deduplicated list and verify count is 1, not 2
      window.processData(deduplicatedTasks, []);
      expect(document.getElementById('stat-tasks').innerText).toBe('1');
    });
  });

  describe('Tag Breakdown', () => {
    // #27: a task counts toward every one of its tags, so the tag slices can add
    // up to more than the time actually tracked. The legend says so, but only
    // when it is true.
    describe('overlap note', () => {
      const today = () => toLocalDate(new Date());
      const tags = [{ id: 'x', title: 'Frontend' }, { id: 'y', title: 'Design' }];
      const note = () => document.querySelector('#pie-legend-container .pie-note');
      const showPie = (metric, dim) => {
        const pie = document.getElementById('pie-chart-select');
        pie.value = metric;
        pie.dispatchEvent(new Event('change'));
        document.getElementById(dim === 'tag' ? 'pie-dim-tag' : 'pie-dim-project').click();
      };

      it('appears in the Tag view when a task carries several tags', () => {
        window.processData([
          { id: 'a', parentId: null, title: 'Both', isDone: true, doneOn: Date.now(), projectId: null,
            tagIds: ['x', 'y'], timeSpentOnDay: { [today()]: 7200000 } },
          { id: 'b', parentId: null, title: 'Loose', isDone: false, projectId: null,
            tagIds: [], timeSpentOnDay: { [today()]: 3600000 } }
        ], [], tags);
        showPie('time', 'tag');
        expect(note()).not.toBeNull();
        expect(note().textContent).toContain('add up to more than the total');
        // Task counts overlap the same way.
        showPie('completed', 'tag');
        expect(note()).not.toBeNull();
      });

      it('stays away from the Project view, which always adds up', () => {
        window.processData([
          { id: 'a', parentId: null, title: 'Both', isDone: false, projectId: null,
            tagIds: ['x', 'y'], timeSpentOnDay: { [today()]: 7200000 } }
        ], [], tags);
        showPie('time', 'project');
        expect(note()).toBeNull();
      });

      it('stays away when no task has more than one tag', () => {
        window.processData([
          { id: 'a', parentId: null, title: 'One tag', isDone: false, projectId: null,
            tagIds: ['x'], timeSpentOnDay: { [today()]: 7200000 } },
          { id: 'b', parentId: null, title: 'No tags', isDone: false, projectId: null,
            tagIds: [], timeSpentOnDay: { [today()]: 3600000 } }
        ], [], tags);
        showPie('time', 'tag');
        expect(note()).toBeNull();
      });
    });

    it('should accumulate time into tagData by tag name', () => {
      const todayStr = toLocalDate(new Date());
      const tags = [{ id: 'tag1', title: 'Frontend' }, { id: 'tag2', title: 'Backend' }];
      const task = {
        id: 't1', parentId: null, title: 'Feature', isDone: false,
        tagIds: ['tag1'],
        timeSpentOnDay: { [todayStr]: 3600000 }
      };
      window.processData([task], [], tags);
      expect(window.latestMetrics || document.getElementById('stat-time').innerText).toBeTruthy();
      // Re-access via a second processData call to inspect returned metrics via stat card
      // tagData["Frontend"] should have 3600000ms = 1h
      // We verify indirectly: stat-time shows 1h 0m
      expect(document.getElementById('stat-time').innerText).toBe('1h 0m');
    });

    it('should count a multi-tag task in each tag bucket', () => {
      const todayStr = toLocalDate(new Date());
      const tags = [{ id: 'tag1', title: 'Frontend' }, { id: 'tag2', title: 'Backend' }];
      const task = {
        id: 't1', parentId: null, title: 'Full-stack work', isDone: false,
        tagIds: ['tag1', 'tag2'],
        timeSpentOnDay: { [todayStr]: 7200000 /* 2h */ }
      };
      window.processData([task], [], tags);
      // Both tags should appear — verify via pie chart data by switching to tag-time
      document.getElementById('pie-chart-select').value = 'tag-time';
      window.updatePieChart();
      // The pie chart should have rendered without error
      const pieEl = document.getElementById('pie-chart-element');
      expect(pieEl).toBeTruthy();
    });

    it('should assign tasks with no tagIds to Untagged', () => {
      const todayStr = toLocalDate(new Date());
      const task = {
        id: 't1', parentId: null, title: 'Misc', isDone: false,
        tagIds: [],
        timeSpentOnDay: { [todayStr]: 1800000 /* 30m */ }
      };
      window.processData([task], [], []);
      // stat-time reflects the 30m; "Untagged" bucket exists internally
      expect(document.getElementById('stat-time').innerText).toBe('0h 30m');
    });

    it('should fall back to tag ID when tag is not in tagsArr', () => {
      const todayStr = toLocalDate(new Date());
      const task = {
        id: 't1', parentId: null, title: 'Unknown tag', isDone: false,
        tagIds: ['unknown-id'],
        timeSpentOnDay: { [todayStr]: 3600000 }
      };
      // Pass empty tags array — tag ID used as display name (no crash)
      window.processData([task], [], []);
      expect(document.getElementById('stat-time').innerText).toBe('1h 0m');
    });
  });

  describe('Navigation & Interactivity', () => {
    it('should switch between Dashboard and Detailed List tabs', () => {
      const dashView = document.getElementById('view-dashboard');
      const detailsView = document.getElementById('view-details');
      const dashBtn = document.getElementById('tab-btn-dashboard');
      const detailsBtn = document.getElementById('tab-btn-details');

      // Default state: Dashboard should be visible and active
      expect(dashView.classList.contains('hidden')).toBe(false);
      expect(detailsView.classList.contains('hidden')).toBe(true);
      expect(dashBtn.classList.contains('active')).toBe(true);

      // Switch to details
      window.switchTab('details');
      expect(dashView.classList.contains('hidden')).toBe(true);
      expect(detailsView.classList.contains('hidden')).toBe(false);
      expect(detailsBtn.classList.contains('active')).toBe(true);

      // back to dashboard again
      window.switchTab('dashboard');
      expect(dashView.classList.contains('hidden')).toBe(false);
      expect(dashBtn.classList.contains('active')).toBe(true);
    });

    it('should show custom date pickers only when Custom Range is selected', () => {
      const presetSelect = document.getElementById('date-preset');
      const customContainer = document.getElementById('custom-date-container');

      // Set to custom
      presetSelect.value = 'custom';
      presetSelect.dispatchEvent(new Event('change'));
      expect(customContainer.classList.contains('hidden')).toBe(false);

      // Set back to week
      presetSelect.value = 'week';
      presetSelect.dispatchEvent(new Event('change'));
      expect(customContainer.classList.contains('hidden')).toBe(true);
    });

    it('today preset should produce a single-day date range', () => {
      const presetSelect = document.getElementById('date-preset');
      presetSelect.value = 'today';
      presetSelect.dispatchEvent(new Event('change'));

      window.processData([], []);

      // The bar chart should contain exactly one bar column (one day)
      const barContainer = document.getElementById('bar-chart-container');
      expect(barContainer.querySelectorAll('.bar-col').length).toBe(1);
    });

    it('should not double-count a parent task and its subtasks for the same day', () => {
      const presetSelect = document.getElementById('date-preset');
      presetSelect.value = 'today';
      presetSelect.dispatchEvent(new Event('change'));

      const todayStr = toLocalDate(new Date());

      // Parent's timeSpentOnDay already reflects the rolled-up total of its subtasks,
      // mirroring how Super Productivity actually stores task time.
      const parent = {
        id: 'parent1', parentId: null, title: 'Update Reports', isDone: true, doneOn: Date.now(),
        timeSpentOnDay: { [todayStr]: 7980000 } // 2h 13m
      };
      const sub1 = {
        id: 'sub1', parentId: 'parent1', title: 'Add requests', isDone: true, doneOn: Date.now(),
        timeSpentOnDay: { [todayStr]: 5160000 } // 1h 26m
      };
      const sub2 = {
        id: 'sub2', parentId: 'parent1', title: 'Write remediations', isDone: true, doneOn: Date.now(),
        timeSpentOnDay: { [todayStr]: 2820000 } // 47m
      };

      window.processData([parent, sub1, sub2], []);

      // Total should equal the parent's rolled-up value, not parent + subtasks.
      expect(document.getElementById('stat-time').innerText).toBe('2h 13m');
    });

    it('this-week preset should include Monday through today and exclude last Sunday', () => {
      const presetSelect = document.getElementById('date-preset');
      presetSelect.value = 'this-week';
      presetSelect.dispatchEvent(new Event('change'));

      // Build a task logged on last Sunday (always before this week's Monday)
      const now = new Date();
      const dayOfWeek = now.getDay();
      const daysToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const lastSunday = new Date(now);
      lastSunday.setDate(now.getDate() - daysToMonday - 1);
      const lastSundayStr = toLocalDate(lastSunday);
      const todayStr = toLocalDate(now);

      const taskThisWeek = { id: 'tw1', parentId: null, title: 'This Week Task', isDone: true, doneOn: now.getTime(), timeSpentOnDay: { [todayStr]: 3600000 } };
      const taskLastWeek = { id: 'tw2', parentId: null, title: 'Last Week Task', isDone: true, doneOn: lastSunday.getTime(), timeSpentOnDay: { [lastSundayStr]: 3600000 } };

      window.processData([taskThisWeek, taskLastWeek], []);

      // Only this week's task time should be counted
      expect(document.getElementById('stat-time').innerText).toBe('1h 0m');

      // Bar chart should have at most 7 bars (Mon–today)
      const barContainer = document.getElementById('bar-chart-container');
      expect(barContainer.querySelectorAll('.bar-col').length).toBeLessThanOrEqual(7);
      expect(barContainer.querySelectorAll('.bar-col').length).toBeGreaterThanOrEqual(1);
    });

    it('bar and pie charts should render for overdue and late types and details show badges', () => {
      // prepare metrics with one overdue task and one late task
      const now = Date.now();
      const yesterdayStr = toLocalDate(new Date(now - 86400000));
      const overdueTask = { id:'t1', parentId:null, title:'Foo', isDone:false, dueDay:'2026-02-20', timeSpentOnDay:{'2026-02-20':0} };
      const lateTask = { id:'t2', parentId:null, title:'Bar', isDone:true, doneOn: now, dueDay: yesterdayStr, timeSpentOnDay:{} };
      window.processData([overdueTask, lateTask], []);

      // verify overdue/late rows appear in the separate overdue section, not the main table
      const overdueRows = document.querySelectorAll('#overdue-table-body tr');
      expect(overdueRows.length).toBe(2);
      const text = Array.from(overdueRows).map(r => r.textContent).join(' ');
      expect(text).toContain('Overdue');
      expect(text).toContain('Late');
      expect(document.getElementById('overdue-section').classList.contains('hidden')).toBe(false);

      const barSelect = document.getElementById('bar-chart-select');
      const pieSelect = document.getElementById('pie-chart-select');
      const barContainer = document.getElementById('bar-chart-container');
      const pieContainer = document.getElementById('pie-chart-element');

      // bar count limits for presets
      const preset = document.getElementById('date-preset');
      preset.value = 'month';
      preset.dispatchEvent(new Event('change'));
      window.processData([overdueTask, lateTask], []);
      expect(barContainer.querySelectorAll('.bar-col').length).toBeLessThanOrEqual(12);
      preset.value = 'year';
      preset.dispatchEvent(new Event('change'));
      window.processData([overdueTask, lateTask], []);
      expect(barContainer.querySelectorAll('.bar-col').length).toBeLessThanOrEqual(12);

      barSelect.value = 'overdue';
      window.updateBarChart();
      expect(barContainer.querySelector('.bar')).not.toBeNull();

      barSelect.value = 'late';
      window.updateBarChart();
      expect(barContainer.querySelector('.bar')).not.toBeNull();

      pieSelect.value = 'overdue';
      window.updatePieChart();
      // JSDOM may not retain gradient string, but legend items should appear
      const pieLegend = document.getElementById('pie-legend-container');
      expect(pieLegend.querySelector('.legend-item')).not.toBeNull();

      pieSelect.value = 'late';
      window.updatePieChart();
      expect(pieLegend.querySelector('.legend-item')).not.toBeNull();
    });

    it('overdue/late tasks with no time entries should appear in overdue section, not the main table', () => {
      // Period = today; overdue task due in the past, late task done after due date
      const preset = document.getElementById('date-preset');
      preset.value = 'today';
      preset.dispatchEvent(new Event('change'));

      const now = Date.now();
      const pastDate = '2026-01-15';
      const overdueTask = { id:'o1', parentId:null, title:'Overdue Thing', isDone:false, dueDay: pastDate, timeSpentOnDay:{} };
      const lateTask = { id:'l1', parentId:null, title:'Late Thing', isDone:true, doneOn: now, dueDay: pastDate, timeSpentOnDay:{} };
      window.processData([overdueTask, lateTask], []);

      // main table should have no rows for these tasks
      const mainRows = document.querySelectorAll('#details-table-body tr');
      const mainText = Array.from(mainRows).map(r => r.textContent).join(' ');
      expect(mainText).not.toContain('Overdue Thing');
      expect(mainText).not.toContain('Late Thing');

      // overdue section should show both
      expect(document.getElementById('overdue-section').classList.contains('hidden')).toBe(false);
      const overdueRows = document.querySelectorAll('#overdue-table-body tr');
      expect(overdueRows.length).toBe(2);
      const overdueText = Array.from(overdueRows).map(r => r.textContent).join(' ');
      expect(overdueText).toContain('Overdue Thing');
      expect(overdueText).toContain('Late Thing');
    });

    it('overdue section should be hidden when there are no overdue or late tasks', () => {
      const task = { id:'t1', parentId:null, title:'Normal Task', isDone:false, dueDay:null, timeSpentOnDay:{} };
      window.processData([task], []);
      expect(document.getElementById('overdue-section').classList.contains('hidden')).toBe(true);
    });

    it('detail list columns are sortable when headers are clicked', () => {
      // use custom range so time entries fall within the period (tasks go to main table, not overdue section)
      // set values directly without dispatching change to avoid double processData call (double sort-handler binding)
      const preset = document.getElementById('date-preset');
      preset.value = 'custom';
      document.getElementById('custom-date-container').classList.remove('hidden');
      document.getElementById('date-from').value = '2026-01-01';
      document.getElementById('date-to').value = '2026-01-02';

      // create two tasks with different dates
      const taskA = { id:'a', parentId:null, title:'A', isDone:true, doneOn: new Date('2026-01-01').getTime(), dueDay:'2026-01-01', timeSpentOnDay:{'2026-01-01':3600000} };
      const taskB = { id:'b', parentId:null, title:'B', isDone:true, doneOn: new Date('2026-01-02').getTime(), dueDay:'2026-01-02', timeSpentOnDay:{'2026-01-02':3600000} };
      window.processData([taskA, taskB], []);
      // capture initial order of date cells
      const initial = Array.from(document.querySelectorAll('#details-table-body tr td:first-child')).map(td => td.textContent);
      expect(initial.length).toBe(2);
      // click date header to toggle order and check indicator
      const dateTh = document.querySelector('#view-details th[data-sort="date"]');
      dateTh.click();
      expect(dateTh.classList.contains('sorted-asc')).toBe(true);
      const after = Array.from(document.querySelectorAll('#details-table-body tr td:first-child')).map(td => td.textContent);
      expect(after[0]).toBe(initial[1]);
      expect(after[1]).toBe(initial[0]);
      // clicking again flips direction
      dateTh.click();
      expect(dateTh.classList.contains('sorted-desc')).toBe(true);
    });

    it('from-weekday preset shows weekday picker and produces correct date range', () => {
      const presetSelect = document.getElementById('date-preset');
      const weekdaySelect = document.getElementById('weekday-select');
      const weekdayPickerContainer = document.getElementById('weekday-picker-container');
      const barContainer = document.getElementById('bar-chart-container');

      presetSelect.value = 'from-weekday';
      presetSelect.dispatchEvent(new Event('change'));
      expect(weekdayPickerContainer.classList.contains('hidden')).toBe(false);

      const today = new Date();
      for (const targetDay of [0, 1, 2, 3, 4, 5, 6]) {
        weekdaySelect.value = String(targetDay);
        weekdaySelect.dispatchEvent(new Event('change'));
        window.processData([], []);
        const daysBack = (today.getDay() - targetDay + 7) % 7;
        expect(barContainer.querySelectorAll('.bar-col').length).toBe(daysBack + 1);
      }

      presetSelect.value = 'today';
      presetSelect.dispatchEvent(new Event('change'));
      expect(weekdayPickerContainer.classList.contains('hidden')).toBe(true);
    });
  });

  describe('Drilldown Tab', () => {
    it('projectDailyData should accumulate time per project per day', () => {
      const projects = [{ id: 'p1', title: 'Alpha' }, { id: 'p2', title: 'Beta' }];
      const tasks = [
        { id: 't1', parentId: null, title: 'T1', isDone: false, projectId: 'p1',
          tagIds: [], timeSpentOnDay: { '2026-01-01': 3600000, '2026-01-02': 7200000 } },
        { id: 't2', parentId: null, title: 'T2', isDone: false, projectId: 'p1',
          tagIds: [], timeSpentOnDay: { '2026-01-01': 1800000 } },
        { id: 't3', parentId: null, title: 'T3', isDone: false, projectId: 'p2',
          tagIds: [], timeSpentOnDay: { '2026-01-01': 5400000 } }
      ];
      document.getElementById('date-preset').value = 'custom';
      document.getElementById('custom-date-container').classList.remove('hidden');
      document.getElementById('date-from').value = '2026-01-01';
      document.getElementById('date-to').value = '2026-01-02';
      window.processData(tasks, projects, []);

      const m = window.latestMetrics;
      expect(m.projectDailyData['Alpha']['2026-01-01']).toBe(5400000);
      expect(m.projectDailyData['Alpha']['2026-01-02']).toBe(7200000);
      expect(m.projectDailyData['Beta']['2026-01-01']).toBe(5400000);
      expect(m.projectDailyData['Beta']['2026-01-02']).toBeUndefined();
    });

    it('tagDailyData should accumulate time per tag per day, counting multi-tag tasks in each tag', () => {
      const tags = [{ id: 'tg1', title: 'Frontend' }, { id: 'tg2', title: 'Backend' }];
      const tasks = [
        { id: 't1', parentId: null, title: 'T1', isDone: false, projectId: null,
          tagIds: ['tg1', 'tg2'], timeSpentOnDay: { '2026-01-01': 3600000 } }
      ];
      document.getElementById('date-preset').value = 'custom';
      document.getElementById('custom-date-container').classList.remove('hidden');
      document.getElementById('date-from').value = '2026-01-01';
      document.getElementById('date-to').value = '2026-01-01';
      window.processData(tasks, [], tags);

      const m = window.latestMetrics;
      expect(m.tagDailyData['Frontend']['2026-01-01']).toBe(3600000);
      expect(m.tagDailyData['Backend']['2026-01-01']).toBe(3600000);
    });

    it('tableEntries should include tagNames with resolved titles', () => {
      const tags = [{ id: 'tg1', title: 'Design' }];
      const todayStr = toLocalDate(new Date());
      const tasks = [
        { id: 't1', parentId: null, title: 'Wireframes', isDone: false, projectId: null,
          tagIds: ['tg1'], timeSpentOnDay: { [todayStr]: 1800000 } }
      ];
      window.processData(tasks, [], tags);
      const entry = window.latestMetrics.tableEntries.find(e => e.taskTitle === 'Wireframes');
      expect(entry).toBeDefined();
      expect(entry.tagNames).toContain('Design');
    });

    it('tableEntries should have Untagged in tagNames for tasks with no tagIds', () => {
      const todayStr = toLocalDate(new Date());
      const tasks = [
        { id: 't1', parentId: null, title: 'Admin', isDone: false,
          tagIds: [], timeSpentOnDay: { [todayStr]: 900000 } }
      ];
      window.processData(tasks, [], []);
      const entry = window.latestMetrics.tableEntries.find(e => e.taskTitle === 'Admin');
      expect(entry.tagNames).toContain('Untagged');
    });

    it('switchTab drilldown should show view-drilldown and hide other views', () => {
      window.switchTab('drilldown');
      expect(document.getElementById('view-drilldown').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('view-dashboard').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('view-details').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('tab-btn-drilldown').classList.contains('active')).toBe(true);
    });

    it('renderDrillDown should populate stat cards for a selected project', () => {
      const todayStr = toLocalDate(new Date());
      const projects = [{ id: 'p1', title: 'Omega' }];
      const tasks = [
        { id: 't1', parentId: null, title: 'Work', isDone: true,
          doneOn: Date.now(), projectId: 'p1', tagIds: [],
          timeSpentOnDay: { [todayStr]: 7200000 } }
      ];
      window.processData(tasks, projects, []);
      window.setDrillDimension('project');
      window.setDrillEntity('Omega');
      expect(document.getElementById('drill-stat-time').textContent).toBe('2h 0m');
      expect(document.getElementById('drill-stat-tasks').textContent).toBe('1');
    });

    it('renderDrillDown should filter table body to show only tasks with the selected tag', () => {
      const todayStr = toLocalDate(new Date());
      const tags = [{ id: 'tg1', title: 'QA' }];
      const tasks = [
        { id: 't1', parentId: null, title: 'Write Tests', isDone: false,
          tagIds: ['tg1'], timeSpentOnDay: { [todayStr]: 3600000 } },
        { id: 't2', parentId: null, title: 'Unrelated Work', isDone: false,
          tagIds: [], timeSpentOnDay: { [todayStr]: 1800000 } }
      ];
      window.processData(tasks, [], tags);
      window.setDrillDimension('tag');
      window.setDrillEntity('QA');
      const rows = document.querySelectorAll('#drill-table-body tr');
      const text = Array.from(rows).map(r => r.textContent).join(' ');
      expect(text).toContain('Write Tests');
      expect(text).not.toContain('Unrelated Work');
    });
  });

  describe('Stats by several tags (#35)', () => {
    const day = (offset) => { const d = new Date(); d.setDate(d.getDate() - offset); return toLocalDate(d); };
    const tags = [
      { id: 'a', title: 'Client A' }, { id: 'd', title: 'Deep work' }, { id: 'm', title: 'Meetings' }
    ];
    const H = 3600000;
    const tasks = () => [
      { id: 't1', parentId: null, title: 'Spec review', isDone: true, doneOn: Date.now(),
        tagIds: ['a', 'd'], timeSpentOnDay: { [day(0)]: 2 * H } },
      { id: 't2', parentId: null, title: 'Kickoff call', isDone: false,
        tagIds: ['a', 'm'], timeSpentOnDay: { [day(0)]: 1 * H } },
      { id: 't3', parentId: null, title: 'Refactor', isDone: false,
        tagIds: ['d'], timeSpentOnDay: { [day(0)]: 4 * H } },
      { id: 't4', parentId: null, title: 'Late invoice', isDone: false, dueDay: day(1),
        tagIds: ['a', 'd'], timeSpentOnDay: {} },
      { id: 't5', parentId: null, title: 'Loose end', isDone: true, doneOn: Date.now(),
        tagIds: [], timeSpentOnDay: { [day(0)]: 30 * 60000 } }
    ];
    const titles = () => Array.from(document.querySelectorAll('#drill-table-body tr')).map(r => r.textContent);
    const chip = (label) => Array.from(document.querySelectorAll('#drill-tag-chips .tag-chip')).find(c => c.textContent === label);

    beforeEach(() => {
      window.processData(tasks(), [], tags);
      window.setDrillDimension('tag');
      window.setDrillMatch('all');
    });

    it('a single tag reads exactly what the per-tag totals say', () => {
      const m = window.latestMetrics;
      ['Client A', 'Deep work', 'Meetings', 'Untagged'].forEach(name => {
        window.setDrillEntity(name);
        const sel = window.drillSelection(m);
        expect(sel.timeMs, name).toBe(m.tagData[name] || 0);
        expect(sel.completed, name).toBe(m.tagCompletedData[name] || 0);
        expect(sel.overdue, name).toBe(m.tagOverdueData[name] || 0);
        expect(sel.late, name).toBe(m.tagLateData[name] || 0);
        expect(sel.daily, name).toEqual(m.tagDailyData[name] || {});
      });
    });

    it('"All of these" keeps only tasks carrying every picked tag', () => {
      window.setDrillEntity('Client A');
      window.toggleDrillTag('Deep work');
      const sel = window.drillSelection(window.latestMetrics);
      expect(sel.timeMs).toBe(2 * H);
      expect(sel.completed).toBe(1);
      expect(sel.overdue).toBe(1);
      expect(document.getElementById('drill-stat-time').textContent).toBe('2h 0m');
      const rows = titles().join(' ');
      expect(rows).toContain('Spec review');
      expect(rows).not.toContain('Kickoff call');
      expect(rows).not.toContain('Refactor');
      expect(document.getElementById('drill-chart-title').textContent).toContain('Client A and Deep work');
    });

    it('"Any of these" counts a task with two picked tags once', () => {
      window.setDrillEntity('Client A');
      window.toggleDrillTag('Deep work');
      window.setDrillMatch('any');
      const m = window.latestMetrics;
      const sel = window.drillSelection(m);
      expect(sel.timeMs).toBe(7 * H);
      expect(sel.timeMs).toBeLessThan(m.tagData['Client A'] + m.tagData['Deep work']);
      expect(sel.overdue).toBe(1);
      expect(document.getElementById('drill-stat-time').textContent).toBe('7h 0m');
      expect(document.getElementById('drill-chart-title').textContent).toContain('Client A or Deep work');
      expect(document.getElementById('drill-match-any').getAttribute('aria-pressed')).toBe('true');
      expect(document.getElementById('drill-match-all').getAttribute('aria-pressed')).toBe('false');
    });

    it('shows chips instead of the dropdown, and they toggle', () => {
      expect(document.getElementById('drill-entity-box').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('drill-tag-picker').classList.contains('hidden')).toBe(false);
      window.setDrillEntity('Meetings');
      expect(chip('Meetings').getAttribute('aria-pressed')).toBe('true');
      const deep = chip('Deep work');
      deep.focus();
      deep.click();
      expect(deep.getAttribute('aria-pressed')).toBe('true');
      expect(document.activeElement).toBe(deep); // not rebuilt under the keyboard
      expect(window.getSetting('drillTagsLast')).toEqual(['Meetings', 'Deep work']);
      window.setDrillDimension('project');
      expect(document.getElementById('drill-entity-box').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('drill-tag-picker').classList.contains('hidden')).toBe(true);
    });

    it('asks for a tag when every chip is off, and does not pick one back on a refresh', () => {
      window.setDrillEntity('Meetings');
      chip('Meetings').click();
      expect(titles().join(' ')).toContain('Pick one or more tags');
      expect(document.getElementById('drill-stat-time').textContent).toBe('0h 0m');
      window.processData(tasks(), [], tags);
      expect(document.querySelectorAll('#drill-tag-chips [aria-pressed="true"]')).toHaveLength(0);
    });

    it('drops a remembered tag that no longer has data', () => {
      window.setDrillEntity('Meetings');
      window.toggleDrillTag('Deep work');
      window.processData(tasks().filter(t => t.id !== 't2'), [], tags);
      expect(Array.from(document.querySelectorAll('#drill-tag-chips [aria-pressed="true"]')).map(c => c.textContent))
        .toEqual(['Deep work']);
    });

    it('exports the picked combination', () => {
      window.setDrillEntity('Client A');
      window.toggleDrillTag('Deep work');
      const summary = window.buildTextSummary('drilldown');
      expect(summary).toContain('Tags: Client A and Deep work');
      expect(summary).toContain('Time Spent: 2h 0m');
      expect(summary).toContain('Spec review');
      expect(summary).not.toContain('Refactor');
      window.setSetting('summaryFormat', 'csv');
      try {
        window.processData(tasks(), [], tags);
        window.setDrillEntity('Client A');
        window.toggleDrillTag('Deep work');
        const csv = window.buildTextSummary('drilldown');
        expect(csv).toContain('Spec review');
        expect(csv).not.toContain('Kickoff call');
      } finally {
        window.setSetting('summaryFormat', window.DEFAULT_SETTINGS.summaryFormat);
      }
    });

    it('validates the remembered picks', () => {
      window.importSettings(JSON.stringify({ drillTagsLast: ['Client A', 7, '', 'x'.repeat(301)], drillTagMatchLast: 'some' }));
      expect(window.getSetting('drillTagsLast')).toEqual(['Client A']);
      expect(window.getSetting('drillTagMatchLast')).toBe('');
    });
  });

  describe('Share / Export', () => {
    const todayStr = toLocalDate(new Date());
    const mockProjects = [
      { id: 'p1', title: 'Website Redesign' },
      { id: 'p2', title: 'Marketing' }
    ];
    const mockTags = [{ id: 'tg1', title: 'Frontend' }];
    const mockTasks = [
      { id: 't1', parentId: null, title: 'Build homepage', isDone: true, doneOn: Date.now(),
        projectId: 'p1', tagIds: ['tg1'], timeSpentOnDay: { [todayStr]: 7200000 } }, // 2h
      { id: 't2', parentId: null, title: 'Email blast', isDone: false,
        projectId: 'p2', tagIds: [], timeSpentOnDay: { [todayStr]: 3600000 } }        // 1h
    ];

    it('getActiveViewNode should report the currently visible tab', () => {
      window.processData(mockTasks, mockProjects, mockTags);
      expect(window.getActiveViewNode().key).toBe('dashboard');
      window.switchTab('details');
      expect(window.getActiveViewNode().key).toBe('details');
      window.switchTab('drilldown');
      const active = window.getActiveViewNode();
      expect(active.key).toBe('drilldown');
      expect(active.node.id).toBe('view-drilldown');
    });

    it('buildTextSummary(dashboard) includes headline stats and per-project time', () => {
      window.processData(mockTasks, mockProjects, mockTags);
      const summary = window.buildTextSummary('dashboard');
      expect(summary).toContain('Productivity Summary');
      expect(summary).toContain('Total Time Tracked: 3h 0m');
      expect(summary).toContain('Tasks Completed: 1 / 2');
      expect(summary).toContain('Time by Project');
      expect(summary).toContain('Website Redesign: 2h 0m');
      expect(summary).toContain('Marketing: 1h 0m');
    });

    it('buildTextSummary(details) renders a markdown table of tracked entries', () => {
      window.processData(mockTasks, mockProjects, mockTags);
      const summary = window.buildTextSummary('details');
      expect(summary).toContain('Detailed Time Log');
      expect(summary).toContain('| Date | Project | Task | Time | Status |');
      expect(summary).toContain('Build homepage');
      expect(summary).toContain('Email blast');
    });

    it('buildTextSummary(drilldown) reflects the selected entity', () => {
      window.processData(mockTasks, mockProjects, mockTags);
      window.setDrillDimension('project');
      window.setDrillEntity('Website Redesign');
      const summary = window.buildTextSummary('drilldown');
      expect(summary).toContain('Project: Website Redesign');
      expect(summary).toContain('Time Spent: 2h 0m');
      expect(summary).toContain('Build homepage');
      expect(summary).not.toContain('Email blast');
    });

    it('buildTextSummary returns a safe message when no data has been processed', () => {
      // window.latestMetrics can leak across tests in the shared JSDOM window; clear it.
      window.latestMetrics = null;
      expect(window.buildTextSummary('dashboard')).toBe('No data available.');
    });

    it('getRangeLabel derives a human-readable range from the processed metrics', () => {
      window.processData(mockTasks, mockProjects, mockTags);
      const label = window.getRangeLabel();
      expect(label).toBe(window.formatDateShort(todayStr)); // single-day "today" preset
    });

    it('inlineComputedStyles copies computed styles onto a detached clone', () => {
      window.processData(mockTasks, mockProjects, mockTags);
      const node = document.getElementById('view-dashboard');
      const clone = node.cloneNode(true);
      window.inlineComputedStyles(node, clone);
      // The root and a known descendant should now carry inline style declarations.
      expect(clone.getAttribute('style')).toBeTruthy();
      const descendant = clone.querySelector('#stat-time');
      expect(descendant).not.toBeNull();
      expect(descendant.getAttribute('style')).toBeTruthy();
    });

    it('inlineComputedStyles stops at an SVG boundary', () => {
      // Its children are drawn with literal presentation attributes already, and
      // walking them is what made a heatmap export take seconds rather than a
      // third of a second.
      window.processData(mockTasks, mockProjects, mockTags);
      const node = document.getElementById('view-dashboard');
      const clone = node.cloneNode(true);
      window.inlineComputedStyles(node, clone);
      const svg = clone.querySelector('#pie-chart-element svg');
      expect(svg).not.toBeNull();
      expect(svg.getAttribute('style')).toBeTruthy();
      // The slices keep their own stroke attribute and gain no inline style.
      const slice = svg.querySelector('circle');
      expect(slice.getAttribute('stroke')).toMatch(/^#/);
      expect(slice.getAttribute('style')).toBeFalsy();
    });

    it('pie chart renders as an inline SVG donut (prints reliably), not a conic-gradient', () => {
      document.getElementById('pie-chart-select').value = 'time';
      window.processData(mockTasks, mockProjects, mockTags);
      const pie = document.getElementById('pie-chart-element');
      const svg = pie.querySelector('svg');
      expect(svg).not.toBeNull();
      // one arc per project with tracked time (Website Redesign + Marketing)
      expect(svg.querySelectorAll('circle').length).toBe(2);
      // no CSS conic-gradient background left behind
      expect(pie.style.background).toBe('');
    });

    it('triggerDownload routes the file to the host window when embedded in an iframe', () => {
      const posted = [];
      Object.defineProperty(window, 'parent', {
        value: { postMessage: (m) => posted.push(m) }, configurable: true
      });
      try {
        window.triggerDownload(new Blob(['x'], { type: 'image/png' }), 'Dashboard');
      } finally {
        Object.defineProperty(window, 'parent', { value: window, configurable: true });
      }
      expect(posted.length).toBe(1);
      expect(posted[0].type).toBe('SP_DASHBOARD_DOWNLOAD');
      expect(posted[0].filename).toMatch(/^dashboard-dashboard-\d{4}-\d{2}-\d{2}\.png$/);
      expect(posted[0].blob).toBeInstanceOf(Blob);
    });
  });

  describe('Settings', () => {
    const todayStr = toLocalDate(new Date());
    const projects = [{ id: 'p1', title: 'Work' }, { id: 'p2', title: 'Personal' }];
    const tags = [{ id: 'tg1', title: 'Frontend' }];
    const tasks = [
      { id: 't1', parentId: null, title: 'Ship feature', isDone: false, projectId: 'p1',
        tagIds: ['tg1'], timeSpentOnDay: { [todayStr]: 7200000 } },                  // 2h, Work
      { id: 't2', parentId: null, title: 'Water plants', isDone: false, projectId: 'p2',
        tagIds: [], timeSpentOnDay: { [todayStr]: 1800000 } }                        // 30m, Personal
    ];

    describe('Store', () => {
      it('starts from the documented defaults', () => {
        expect(window.getSetting('weekStartsOn')).toBe(1);
        expect(window.getSetting('timeFormat')).toBe('hm');
        expect(window.getSetting('debugLogging')).toBe(false);
        expect(window.getSetting('includeArchived')).toBe(true);
        expect(window.getSetting('excludedProjects')).toEqual([]);
      });

      it('persists a change into a single localStorage blob', () => {
        window.setSetting('timeFormat', 'decimal');
        const raw = JSON.parse(localStorage.getItem(window.SETTINGS_KEY));
        expect(raw.timeFormat).toBe('decimal');
        expect(raw.schemaVersion).toBe(1);
      });

      it('migrates the pre-settings localStorage keys and removes them', () => {
        localStorage.clear();
        localStorage.setItem('sp-dashboard-date-preset', 'this-week');
        localStorage.setItem('sp-dashboard-pie-dim', 'tag');
        localStorage.setItem('sp-dashboard-drill-entity', 'Work');

        // Re-boot the script against the seeded legacy keys.
        document.documentElement.innerHTML = html;
        const script = Array.from(document.querySelectorAll('script'))
          .find(s => !s.src && s.textContent.includes('processData'));
        new Function(script.textContent).call(window);

        expect(window.getSetting('periodLast')).toBe('this-week');
        expect(window.getSetting('pieDimLast')).toBe('tag');
        expect(window.getSetting('drillEntityLast')).toBe('Work');
        expect(localStorage.getItem('sp-dashboard-date-preset')).toBeNull();
        expect(localStorage.getItem('sp-dashboard-pie-dim')).toBeNull();
        // …and the migrated values drive the opening state.
        expect(document.getElementById('date-preset').value).toBe('this-week');
      });

      it('ignores unknown keys and repairs values of the wrong type', () => {
        localStorage.setItem(window.SETTINGS_KEY, JSON.stringify({
          weekStartsOn: 'not-a-number', workingDays: 'nope', bogusKey: 42
        }));
        document.documentElement.innerHTML = html;
        const script = Array.from(document.querySelectorAll('script'))
          .find(s => !s.src && s.textContent.includes('processData'));
        new Function(script.textContent).call(window);

        expect(window.getSetting('weekStartsOn')).toBe(1);
        expect(window.getSetting('workingDays')).toEqual([1, 2, 3, 4, 5]);
        expect(window.getAllSettings().bogusKey).toBeUndefined();
      });

      it('reset returns every setting to its default', () => {
        window.setSetting('timeFormat', 'minutes');
        window.setSetting('excludedProjects', ['Personal']);
        window.resetSettings();
        expect(window.getSetting('timeFormat')).toBe('hm');
        expect(window.getSetting('excludedProjects')).toEqual([]);
      });

      it('import applies a settings blob and drops keys it does not recognise', () => {
        window.importSettings(JSON.stringify({ timeFormat: 'decimal', nonsense: true }));
        expect(window.getSetting('timeFormat')).toBe('decimal');
        expect(window.getAllSettings().nonsense).toBeUndefined();
      });

      it('import rejects malformed JSON without touching the current settings', () => {
        window.setSetting('timeFormat', 'minutes');
        window.importSettings('{ not json');
        expect(window.getSetting('timeFormat')).toBe('minutes');
      });
    });

    // An imported settings file is untrusted: it may be shared, stale or simply
    // corrupt. Type alone is not enough — a well-typed string in the wrong
    // place used to throw during init and take the whole dashboard down.
    describe('Untrusted input', () => {
      const reboot = () => {
        document.documentElement.innerHTML = html;
        const script = Array.from(document.querySelectorAll('script'))
          .find(s => !s.src && s.textContent.includes('processData'));
        new Function(script.textContent).call(window);
      };

      it('rejects an out-of-enum tab, which previously threw during init', () => {
        window.importSettings(JSON.stringify({ tabPinned: 'evil', tabMode: 'pin' }));
        expect(window.getSetting('tabPinned')).toBe('dashboard');
        expect(() => reboot()).not.toThrow();
        expect(document.getElementById('view-dashboard').classList.contains('hidden')).toBe(false);
      });

      it('rejects an out-of-enum tabLast on the remember path too', () => {
        window.importSettings(JSON.stringify({ tabLast: 'evil', tabMode: 'remember' }));
        // Falls back to '' — "nothing remembered" — so tabPinned decides.
        expect(window.getSetting('tabLast')).toBe('');
        expect(() => reboot()).not.toThrow();
        expect(document.getElementById('view-dashboard').classList.contains('hidden')).toBe(false);
      });

      it('switchTab falls back rather than throwing on an unknown tab', () => {
        expect(() => window.switchTab('nope')).not.toThrow();
        expect(document.getElementById('view-dashboard').classList.contains('hidden')).toBe(false);
      });

      it('rejects out-of-enum values across every enumerated setting', () => {
        window.importSettings(JSON.stringify({
          palette: 'constructor', theme: 'evil', barGrouping: 'zzz',
          periodPinned: 'nope', sortKey: 'toString', summaryFormat: 'xml'
        }));
        expect(window.getSetting('palette')).toBe('default');
        expect(window.getSetting('theme')).toBe('auto');
        expect(window.getSetting('barGrouping')).toBe('auto');
        expect(window.getSetting('periodPinned')).toBe('today');
        expect(window.getSetting('sortKey')).toBe('date');
        expect(window.getSetting('summaryFormat')).toBe('slack');
      });

      it('refuses a refresh interval that is not one of the offered values', () => {
        window.importSettings(JSON.stringify({ refreshMs: 1 }));
        expect(window.getSetting('refreshMs')).toBe(30000);
      });

      it('clamps free-form numeric goals to their range', () => {
        window.importSettings(JSON.stringify({ dailyTimeGoalH: 1e9, weeklyTimeGoalH: -5, dailyTaskGoal: 0 }));
        expect(window.getSetting('dailyTimeGoalH')).toBe(24);
        expect(window.getSetting('weeklyTimeGoalH')).toBe(1);
        expect(window.getSetting('dailyTaskGoal')).toBe(1);
      });

      it('drops array members that are not legal values', () => {
        window.importSettings(JSON.stringify({
          workingDays: [0, 1, 'x', {}, 99],
          statCards: ['time', '<svg onload=alert(1)>']
        }));
        expect(window.getSetting('workingDays')).toEqual([0, 1]);
        expect(window.getSetting('statCards')).toEqual(['time']);
      });

      it('caps the exclusion lists so one file cannot bloat the store', () => {
        window.importSettings(JSON.stringify({
          excludedProjects: Array.from({ length: 10000 }, (_, i) => 'p' + i),
          excludedTags: ['ok', 123, null, 'x'.repeat(5000)]
        }));
        expect(window.getSetting('excludedProjects').length).toBe(500);
        expect(window.getSetting('excludedTags')).toEqual(['ok']);
      });

      it('leaves no prototype pollution behind', () => {
        window.importSettings('{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"p2":"yes"}}}');
        expect({}.polluted).toBeUndefined();
        expect({}.p2).toBeUndefined();
      });

      // The tag picker in Settings reads the cached tag list, so it doubles as
      // a window onto what a postMessage did or didn't manage to change.
      const tagPickerOptions = () => {
        window.openSettings();
        window.renderSettingsPanel();
        document.getElementById('settings-rail').querySelector('[data-section="data"]')
          .dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const picker = document.querySelectorAll('.set-chips select')[1];
        return picker ? Array.from(picker.options).map(o => o.textContent) : [];
      };

      it('accepts SP_STATE_CHANGED from the host frame', () => {
        window.dispatchEvent(new MessageEvent('message', {
          data: { type: 'SP_STATE_CHANGED', tags: [{ id: 'h1', title: 'FromHost' }] },
          source: window.parent
        }));
        expect(tagPickerOptions()).toContain('FromHost');
      });

      it('keeps only well-formed tags from the host message', () => {
        window.dispatchEvent(new MessageEvent('message', {
          data: { type: 'SP_STATE_CHANGED', tags: [
            { id: 'good', title: 'Keep' },
            { id: 'no-title' },                       // title falls back to id
            'a string', null, 42, [],                 // not objects at all
            { title: 'no id' },                       // unusable without an id
            { id: '', title: 'empty id' },
            { id: 'extra', title: 'Fields', evil: () => {}, __proto__: { x: 1 } }
          ] },
          source: window.parent
        }));
        const opts = tagPickerOptions();
        expect(opts).toContain('Keep');
        expect(opts).toContain('no-title');   // id used as the label
        expect(opts).toContain('Fields');
        expect(opts).not.toContain('no id');
        expect(opts).not.toContain('empty id');
        expect({}.x).toBeUndefined();
      });

      it('ignores SP_STATE_CHANGED from any other sender', () => {
        // plugin.js posts from the host page. Anything else with a handle on
        // this frame — another installed plugin — must not drive our state.
        window.dispatchEvent(new MessageEvent('message', {
          data: { type: 'SP_STATE_CHANGED', tags: [{ id: 'h1', title: 'FromHost' }] },
          source: window.parent
        }));
        expect(tagPickerOptions()).toContain('FromHost');

        window.dispatchEvent(new MessageEvent('message', {
          data: { type: 'SP_STATE_CHANGED', tags: [{ id: 'e1', title: 'AttackerTag' }] },
          source: { postMessage() {} }
        }));
        const opts = tagPickerOptions();
        expect(opts).not.toContain('AttackerTag');
        expect(opts).toContain('FromHost'); // the real list survived
      });
    });

    describe('Untrusted input (continued)', () => {
      it('keeps hostile strings as inert text in the settings UI', () => {
        window.importSettings(JSON.stringify({ excludedProjects: ['<img src=x onerror=alert(1)>'] }));
        window.openSettings();
        document.getElementById('settings-rail').querySelector('[data-section="data"]')
          .dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const chip = document.querySelector('.set-chip');
        expect(chip.textContent).toContain('<img src=x onerror=alert(1)>');
        expect(document.querySelectorAll('#settings-panel img').length).toBe(0);
      });

      it('still accepts a legitimate config, including states only the UI reaches', () => {
        window.importSettings(JSON.stringify({
          theme: 'dark', palette: 'colorblind', refreshMs: 60000,
          weekStartsOn: 0, dailyTimeGoalH: 8, tabPinned: 'details', tabMode: 'pin',
          periodLast: 'custom', dateFromLast: '2026-01-01', drillEntityLast: 'Work'
        }));
        expect(window.getSetting('theme')).toBe('dark');
        expect(window.getSetting('palette')).toBe('colorblind');
        expect(window.getSetting('refreshMs')).toBe(60000);
        expect(window.getSetting('weekStartsOn')).toBe(0);
        expect(window.getSetting('dailyTimeGoalH')).toBe(8);
        expect(window.getSetting('tabPinned')).toBe('details');
        // 'custom' is reachable from the Period control but is not a pinnable default
        expect(window.getSetting('periodLast')).toBe('custom');
        expect(window.getSetting('dateFromLast')).toBe('2026-01-01');
        expect(window.getSetting('drillEntityLast')).toBe('Work');
      });

      it('rejects a malformed stored date without discarding the rest', () => {
        window.importSettings(JSON.stringify({ dateFromLast: 'not-a-date', dateToLast: '2026-03-01' }));
        expect(window.getSetting('dateFromLast')).toBe('');
        expect(window.getSetting('dateToLast')).toBe('2026-03-01');
      });

      it('every enumerated setting offers exactly the values it will accept', () => {
        // The UI and the validator must read from the same list.
        const seen = new Set();
        window.SETTINGS_SECTIONS.forEach(section => section.rows.forEach(row =>
          row.controls.forEach(ctrl => {
            if (!ctrl.key || !ctrl.options || ctrl.type === 'days' || ctrl.type === 'checks') return;
            if (typeof window.DEFAULT_SETTINGS[ctrl.key] === 'boolean') return;
            seen.add(ctrl.key);
            ctrl.options.forEach(o => {
              window.importSettings(JSON.stringify({ [ctrl.key]: o.v }));
              expect(window.getSetting(ctrl.key), `${ctrl.key} should accept ${o.v}`).toBe(o.v);
            });
          })));
        expect(seen.size).toBeGreaterThan(15);
      });
    });

    describe('General', () => {
      it('timeFormat switches formatTime between hours, decimal and minutes', () => {
        expect(window.formatTime(9000000)).toBe('2h 30m');
        window.setSetting('timeFormat', 'decimal');
        expect(window.formatTime(9000000)).toBe('2.50h');
        window.setSetting('timeFormat', 'minutes');
        expect(window.formatTime(9000000)).toBe('150m');
      });

      // #26: the pie legend and the bar tooltips used their own decimal-hours
      // formatter, so they ignored this setting while the rest of the page obeyed it.
      it('timeFormat applies to the pie legend and the bar chart tooltips', () => {
        const today = toLocalDate(new Date());
        const tasks = [{ id: 'tf', parentId: null, title: 'Long task', isDone: false,
          projectId: 'p1', tagIds: [], timeSpentOnDay: { [today]: 9000000 } }]; // 2h 30m
        const legendFor = () => document.getElementById('pie-legend-container').textContent;
        const barValues = (id) => [...document.querySelectorAll(`#${id} .bar`)].map(b => b.getAttribute('data-val'));
        const pie = document.getElementById('pie-chart-select');
        const bar = document.getElementById('bar-chart-select');
        pie.value = 'time';
        bar.value = 'time';

        // setSetting re-processes from the cached tasks, which a test drives directly,
        // so each format is set first and the data processed after.
        [['hm', '2h 30m'], ['decimal', '2.50h'], ['minutes', '150m']].forEach(([fmt, shown]) => {
          window.setSetting('timeFormat', fmt);
          window.processData(tasks, [{ id: 'p1', title: 'Alpha' }], []);
          expect(legendFor(), fmt).toContain(shown);
          expect(barValues('bar-chart-container'), fmt).toContain(shown);
          window.setDrillDimension('project');
          window.setDrillEntity('Alpha');
          expect(barValues('drill-bar-chart-container'), fmt).toContain(shown);
        });
        expect(legendFor()).not.toContain('2.5h');
      });

      it('dateFormat iso leaves the date as a plain ISO day', () => {
        window.setSetting('dateFormat', 'iso');
        expect(window.formatDateShort('2026-02-22')).toBe('2026-02-22');
        window.setSetting('dateFormat', 'eu');
        expect(window.formatDateShort('2026-02-22')).toBe('22 Feb 2026');
      });

      it('weekStartsOn moves where "This Week" begins', () => {
        // 2026-03-11 is a Wednesday.
        vi.useFakeTimers({ now: new Date('2026-03-11T12:00:00').getTime() });
        const preset = document.getElementById('date-preset');
        preset.value = 'this-week';
        preset.dispatchEvent(new Event('change'));

        window.processData([], []);
        // Monday start → Mon 9th through Wed 11th
        expect(window.latestMetrics.weeklyData.labels[0]).toBe('2026-03-09');

        window.setSetting('weekStartsOn', 0);
        window.processData([], []);
        // Sunday start → Sun 8th through Wed 11th
        expect(window.latestMetrics.weeklyData.labels[0]).toBe('2026-03-08');
        vi.useRealTimers();
      });

      it('hideNonWorkingDays drops weekends out of the range', () => {
        vi.useFakeTimers({ now: new Date('2026-03-15T12:00:00').getTime() }); // a Sunday
        const preset = document.getElementById('date-preset');
        preset.value = 'week'; // past 7 days: Mon 9th – Sun 15th
        preset.dispatchEvent(new Event('change'));

        window.processData([], []);
        expect(window.latestMetrics.weeklyData.labels.length).toBe(7);

        window.setSetting('hideNonWorkingDays', true);
        window.processData([], []);
        const labels = window.latestMetrics.weeklyData.labels;
        expect(labels.length).toBe(5);
        expect(labels).not.toContain('2026-03-14'); // Saturday
        expect(labels).not.toContain('2026-03-15'); // Sunday
        vi.useRealTimers();
      });
    });

    describe('Data & Filtering', () => {
      it('excludedProjects removes the project from every metric', () => {
        window.processData(tasks, projects, tags);
        expect(document.getElementById('stat-time').innerText).toBe('2h 30m');
        expect(window.latestMetrics.projectData['Personal']).toBe(1800000);

        window.setSetting('excludedProjects', ['Personal']);
        window.processData(tasks, projects, tags);
        expect(document.getElementById('stat-time').innerText).toBe('2h 0m');
        expect(window.latestMetrics.projectData['Personal']).toBeUndefined();
        expect(window.latestMetrics.tableEntries.some(e => e.projectName === 'Personal')).toBe(false);
      });

      it('excludedTags drops any task carrying that tag', () => {
        window.setSetting('excludedTags', ['Frontend']);
        window.processData(tasks, projects, tags);
        expect(document.getElementById('stat-time').innerText).toBe('0h 30m');
        expect(window.latestMetrics.projectData['Work']).toBeUndefined();
      });

      it('minEntryMs keeps short entries out of the totals', () => {
        window.setSetting('minEntryMs', 3600000); // 1 hour
        window.processData(tasks, projects, tags);
        expect(document.getElementById('stat-time').innerText).toBe('2h 0m'); // the 30m entry is gone
        expect(window.latestMetrics.tableEntries.length).toBe(1);
      });

      it('includeRunningTimer excludes the in-progress session when off', () => {
        const running = [{ id: 'r1', parentId: null, title: 'Timing now', isDone: false,
          projectId: 'p1', tagIds: [], timeSpentOnDay: { [todayStr]: 3600000 }, currentSessionTime: 1800000 }];
        window.processData(running, projects, []);
        expect(document.getElementById('stat-time').innerText).toBe('1h 30m');

        window.setSetting('includeRunningTimer', false);
        window.processData(running, projects, []);
        expect(document.getElementById('stat-time').innerText).toBe('1h 0m');
      });

      it('showSubtaskRows lists subtasks without changing any total', () => {
        const withChild = [
          { id: 'p', parentId: null, title: 'Parent', isDone: false, projectId: 'p1', tagIds: [],
            timeSpentOnDay: { [todayStr]: 7200000 } },
          { id: 'c', parentId: 'p', title: 'Child', isDone: false, projectId: 'p1', tagIds: [],
            timeSpentOnDay: { [todayStr]: 3600000 } }
        ];
        window.processData(withChild, projects, []);
        expect(document.getElementById('stat-time').innerText).toBe('2h 0m');
        expect(window.latestMetrics.tableEntries.length).toBe(1);

        window.setSetting('showSubtaskRows', true);
        window.processData(withChild, projects, []);
        expect(document.getElementById('stat-time').innerText).toBe('2h 0m'); // unchanged
        expect(window.latestMetrics.tableEntries.length).toBe(2);
        expect(window.latestMetrics.tableEntries.some(e => e.isSubtask)).toBe(true);
      });

      // #48: a subtask's time counts toward its parent, so its own running total
      // stays 0, and the "completed with no time" fallback mistook that for no time.
      describe('completed subtasks with tracked time (#48)', () => {
        const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return toLocalDate(d); };
        const family = (child = {}) => [
          { id: 'p', parentId: null, title: 'Parent', isDone: false, projectId: 'p1', tagIds: [],
            timeSpentOnDay: { [todayStr]: 7200000 } },
          { id: 'c', parentId: 'p', title: 'Child', isDone: true, doneOn: Date.now(), projectId: 'p1', tagIds: [],
            timeSpentOnDay: { [todayStr]: 1800000 }, ...child }
        ];
        const childRows = () => window.latestMetrics.tableEntries.filter(e => e.taskTitle === 'Child');

        it('adds no zero-time row with subtask rows off', () => {
          window.processData(family(), projects, []);
          expect(childRows()).toEqual([]);
          expect(window.latestMetrics.tableEntries.map(e => e.taskTitle)).toEqual(['Parent']);
          expect(document.getElementById('stat-time').innerText).toBe('2h 0m');
          expect(document.getElementById('stat-tasks').innerText).toBe('1'); // still counted as completed
        });

        it('lists only the real time row with subtask rows on', () => {
          window.setSetting('showSubtaskRows', true);
          window.processData(family(), projects, []);
          expect(childRows().map(e => e.timeSpent)).toEqual([1800000]);
          expect(childRows()[0].isSubtask).toBe(true);
          expect(document.getElementById('stat-time').innerText).toBe('2h 0m'); // no double count
        });

        // With subtask rows on the subtask has its own row, badge included. With
        // them off its time is on the parent's row, so the Overdue & Late section
        // is the only place the list can show it (reported in the catalog review).
        const overdueTitles = () => window.latestMetrics.overdueEntries.map(e => e.taskTitle);

        it('lists a late subtask with time under Overdue & Late only while subtask rows are off', () => {
          const late = family({ dueDay: yesterday() });
          window.processData(late, projects, []);
          expect(overdueTitles()).toEqual(['Child (Late)']);
          expect(window.latestMetrics.lateCompleted).toBe(1);

          window.setSetting('showSubtaskRows', true);
          window.processData(late, projects, []);
          expect(overdueTitles()).toEqual([]);
          expect(childRows().map(e => e.late)).toEqual([true]); // its own row carries the badge
        });

        it('lists an open overdue subtask with time under Overdue & Late while subtask rows are off', () => {
          const open = family({ isDone: false, doneOn: null, dueDay: yesterday() });
          window.processData(open, projects, []);
          expect(overdueTitles()).toEqual(['Child (Overdue)']);
          expect(document.getElementById('stat-overdue').innerText).toBe('1');
          expect(childRows()).toEqual([]); // still no zero-time row in the main table

          window.setSetting('showSubtaskRows', true);
          window.processData(open, projects, []);
          expect(overdueTitles()).toEqual([]);
          expect(childRows().map(e => e.overdue)).toEqual([true]);
        });

        it('keeps an overdue top-level task with time out of Overdue & Late', () => {
          const parentOverdue = family();
          parentOverdue[0].dueDay = yesterday();
          window.processData(parentOverdue, projects, []);
          expect(overdueTitles()).toEqual([]);
        });

        it('still lists a completed subtask that has no time at all', () => {
          window.processData(family({ timeSpentOnDay: {} }), projects, []);
          expect(childRows().map(e => e.timeSpent)).toEqual([0]);
        });
      });

      it('noDueDateOverdue counts undated open tasks as overdue', () => {
        window.processData(tasks, projects, tags);
        expect(document.getElementById('stat-overdue').innerText).toBe('0');

        window.setSetting('noDueDateOverdue', true);
        window.processData(tasks, projects, tags);
        expect(document.getElementById('stat-overdue').innerText).toBe('2');
      });
    });

    describe('Appearance', () => {
      it('statCards hides the cards that are unchecked', () => {
        window.processData(tasks, projects, tags);
        expect(document.getElementById('stat-card-late').classList.contains('hidden')).toBe(false);

        window.setSetting('statCards', ['time', 'completed']);
        expect(document.getElementById('stat-card-late').classList.contains('hidden')).toBe(true);
        expect(document.getElementById('stat-card-overdue').classList.contains('hidden')).toBe(true);
        expect(document.getElementById('stat-card-time').classList.contains('hidden')).toBe(false);
      });

      it('pieMaxSlices rolls the tail into a single Other slice', () => {
        const many = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({
          id, parentId: null, title: `Task ${id}`, isDone: false, projectId: `pr${i}`,
          tagIds: [], timeSpentOnDay: { [todayStr]: (6 - i) * 600000 }
        }));
        const manyProjects = many.map((t, i) => ({ id: `pr${i}`, title: `Project ${i}` }));
        document.getElementById('pie-chart-select').value = 'time';

        window.setSetting('pieMaxSlices', 0);
        window.processData(many, manyProjects, []);
        expect(document.querySelectorAll('#pie-chart-element circle').length).toBe(6);

        window.setSetting('pieMaxSlices', 5);
        window.processData(many, manyProjects, []);
        expect(document.querySelectorAll('#pie-chart-element circle').length).toBe(6); // 5 + Other
        expect(document.getElementById('pie-legend-container').textContent).toContain('Other');
      });

      it('tablePageSize caps the Detailed List and says so', () => {
        const dates = ['2026-01-01', '2026-01-02', '2026-01-03'];
        const spread = [{ id: 's1', parentId: null, title: 'Spread', isDone: false, projectId: 'p1',
          tagIds: [], timeSpentOnDay: Object.fromEntries(dates.map(d => [d, 3600000])) }];
        const preset = document.getElementById('date-preset');
        preset.value = 'custom';
        document.getElementById('date-from').value = '2026-01-01';
        document.getElementById('date-to').value = '2026-01-03';
        preset.dispatchEvent(new Event('change'));

        window.setSetting('tablePageSize', 0);
        window.processData(spread, projects, []);
        expect(document.querySelectorAll('#details-table-body tr').length).toBe(3);

        window.setSetting('tablePageSize', 2);
        window.processData(spread, projects, []);
        const rows = document.querySelectorAll('#details-table-body tr');
        expect(rows.length).toBe(3); // 2 entries + the "showing 2 of 3" footer
        expect(rows[2].textContent).toContain('Showing 2 of 3');
      });

      it('theme puts an explicit override class on the body', () => {
        window.setSetting('theme', 'light');
        expect(document.body.classList.contains('force-light')).toBe(true);
        window.setSetting('theme', 'dark');
        expect(document.body.classList.contains('force-light')).toBe(false);
        expect(document.body.classList.contains('force-dark')).toBe(true);
        window.setSetting('theme', 'auto');
        expect(document.body.classList.contains('force-dark')).toBe(false);
      });
    });

    describe('Advanced', () => {
      it('exportFilename honours the {tab}, {range} and {date} tokens', () => {
        window.processData(tasks, projects, tags);
        window.setSetting('exportFilename', 'report-{tab}');
        expect(window.buildExportFilename('Detailed List', 'png')).toBe('report-detailed-list.png');
        window.setSetting('exportFilename', 'x-{date}');
        expect(window.buildExportFilename('Dashboard', 'png')).toBe(`x-${todayStr}.png`);
      });

      it('exportFilename cannot produce a traversal or flag-like name', () => {
        window.processData(tasks, projects, tags);
        [
          ['../../etc/passwd', 'etc-passwd.png'],
          ['..', 'dashboard.png'],
          ['-rf', 'rf.png'],
          ['.hidden', 'hidden.png'],
          ['a/b\\c:d*e?f"g<h>i|j', 'a-b-c-d-e-f-g-h-i-j.png']
        ].forEach(([pattern, expected]) => {
          window.setSetting('exportFilename', pattern);
          expect(window.buildExportFilename('Dashboard', 'png'), pattern).toBe(expected);
        });
      });

      it('summaryFormat switches the copied summary between Slack, Markdown and CSV', () => {
        // setSetting re-runs processData over the cached task list, which is
        // empty here, so each format is re-fed the fixtures before asserting.
        window.processData(tasks, projects, tags);
        expect(window.buildTextSummary('dashboard')).toContain('*Productivity Summary*');

        window.setSetting('summaryFormat', 'markdown');
        window.processData(tasks, projects, tags);
        expect(window.buildTextSummary('dashboard')).toContain('**Productivity Summary**');

        window.setSetting('summaryFormat', 'csv');
        window.processData(tasks, projects, tags);
        const csv = window.buildTextSummary('dashboard');
        expect(csv.split('\n')[0]).toBe('Metric,Value');
        expect(csv).toContain('Total Time Tracked,2h 30m');
      });

      it('csv leaves only letter- or digit-initial cells bare', () => {
        // Allowlist, not denylist: a leading character nobody enumerated must
        // still be quoted rather than shipped as a live formula.
        const exotic = ['\tTAB-led', '|DDE', ' null-led', ' space-led', '=classic', '−unicode-minus'];
        const tasks = exotic.map((title, i) => ({
          id: 'x' + i, parentId: null, title, isDone: false, projectId: 'p1',
          tagIds: [], timeSpentOnDay: { [todayStr]: 60000 * (i + 1) }
        }));
        window.setSetting('summaryFormat', 'csv');
        window.processData(tasks, [{ id: 'p1', title: 'Safe' }], []);
        const csv = window.buildTextSummary('details');

        exotic.forEach(title => {
          expect(csv, `${JSON.stringify(title)} must be forced to text`).toContain(`'${title}`);
        });
        // …while ordinary names stay untouched.
        expect(csv).toContain(',Safe,');
      });

      it('csv summary neutralises spreadsheet formula injection', () => {
        // A CSV export leaves the plugin and is opened by another application,
        // so a hostile task title must not be evaluated as a formula there.
        const evil = ['=cmd|\'/c calc\'!A1', '@SUM(1+1)*cmd', '+1-1', '-2+3'].map((title, i) => ({
          id: 'e' + i, parentId: null, title, isDone: false, projectId: 'p1',
          tagIds: [], timeSpentOnDay: { [todayStr]: 60000 * (i + 1) }
        }));
        window.setSetting('summaryFormat', 'csv');
        window.processData(evil, [{ id: 'p1', title: '-2+3' }], []);
        const csv = window.buildTextSummary('details');

        csv.split('\n').slice(1).forEach(line => {
          line.split(',').forEach(field => {
            expect(field.replace(/^"/, '')[0]).not.toMatch(/[=+\-@]/);
          });
        });
        expect(csv).toContain("'=cmd|'/c calc'!A1");
        expect(csv).toContain("'@SUM(1+1)*cmd");
        expect(csv).toContain("'-2+3"); // the project name too, not just titles
      });

      it('csv summary of the Detailed List quotes fields containing commas', () => {
        const commaTask = [{ id: 'c1', parentId: null, title: 'Fix bug, then test', isDone: false,
          projectId: 'p1', tagIds: [], timeSpentOnDay: { [todayStr]: 3600000 } }];
        window.setSetting('summaryFormat', 'csv');
        window.processData(commaTask, projects, []);
        expect(window.buildTextSummary('details')).toContain('"Fix bug, then test"');
      });
    });

    describe('Modal', () => {
      it('the gear opens the modal and Done closes it', () => {
        const overlay = document.getElementById('settings-overlay');
        expect(overlay.classList.contains('hidden')).toBe(true);
        document.getElementById('settings-btn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(overlay.classList.contains('hidden')).toBe(false);
        document.getElementById('settings-done').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(overlay.classList.contains('hidden')).toBe(true);
      });

      it('renders a rail entry per section and switches panels on click', () => {
        window.openSettings();
        const rail = document.getElementById('settings-rail');
        expect(rail.querySelectorAll('[data-section]').length).toBe(window.SETTINGS_SECTIONS.length);
        expect(document.querySelector('.settings-panel-title').textContent).toBe('General');

        rail.querySelector('[data-section="appearance"]')
          .dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(document.querySelector('.settings-panel-title').textContent).toBe('Appearance');
      });

      it('clicking a control writes the setting straight through', () => {
        window.openSettings();
        const panel = document.getElementById('settings-panel');
        // General is the opening section; the first row is Start of week.
        const select = panel.querySelector('select[data-key="weekStartsOn"]');
        select.value = '0';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        expect(window.getSetting('weekStartsOn')).toBe(0);

        const satButton = panel.querySelector('.set-day[data-value="6"]');
        expect(satButton.classList.contains('active')).toBe(false);
        satButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(window.getSetting('workingDays')).toContain(6);
      });

      it('a pinned control enables its value picker, remember disables it', () => {
        window.openSettings();
        const rail = document.getElementById('settings-rail');
        rail.querySelector('[data-section="defaults"]')
          .dispatchEvent(new MouseEvent('click', { bubbles: true }));

        const panel = document.getElementById('settings-panel');
        expect(panel.querySelector('select[data-key="periodPinned"]').disabled).toBe(true);

        panel.querySelector('button[data-key="periodMode"][data-value="pin"]')
          .dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(window.getSetting('periodMode')).toBe('pin');
        expect(panel.querySelector('select[data-key="periodPinned"]').disabled).toBe(false);
      });

      it('the excluded-project picker adds and removes chips', () => {
        window.processData(tasks, projects, tags);
        // The chip source reads the cached project list the host supplied.
        window.setSetting('excludedProjects', ['Personal']);
        window.openSettings();
        document.getElementById('settings-rail').querySelector('[data-section="data"]')
          .dispatchEvent(new MouseEvent('click', { bubbles: true }));

        const chip = document.querySelector('.set-chip');
        expect(chip.textContent).toContain('Personal');
        chip.querySelector('button[data-remove="Personal"]')
          .dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(window.getSetting('excludedProjects')).toEqual([]);
      });
    });
  });

  // The Total Time card's goal must match the period in view: a single day compares
  // against the daily target, a week against the weekly target, and anything else
  // shows no bar (rather than measuring e.g. one day against a 35h weekly goal).
  describe('Time goal matched to the period', () => {
    it('uses the daily target for a single-day period', () => {
      expect(window.timeGoalKindForPeriod('today', 0)).toBe('daily');
    });

    it('uses the weekly target for week-length presets', () => {
      expect(window.timeGoalKindForPeriod('this-week', 0)).toBe('weekly');
      expect(window.timeGoalKindForPeriod('week', 0)).toBe('weekly');
      expect(window.timeGoalKindForPeriod('from-weekday', 0)).toBe('weekly');
    });

    it('shows no goal for month and year periods', () => {
      expect(window.timeGoalKindForPeriod('month', 0)).toBeNull();
      expect(window.timeGoalKindForPeriod('year', 0)).toBeNull();
    });

    it('resolves a custom range by its day span', () => {
      expect(window.timeGoalKindForPeriod('custom', 1)).toBe('daily');
      expect(window.timeGoalKindForPeriod('custom', 7)).toBe('weekly');
      expect(window.timeGoalKindForPeriod('custom', 3)).toBeNull();
      expect(window.timeGoalKindForPeriod('custom', 30)).toBeNull();
    });
  });

  describe('Habits tab (#34)', () => {
    const TODAY = '2026-03-04'; // a Wednesday
    const occ = (key, title, day, done, extra) => Object.assign({
      id: `${key}-${day}`, parentId: null, title, repeatCfgId: key, dueDay: day,
      isDone: done, doneOn: done ? new Date(`${day}T08:00:00`).getTime() : null,
      projectId: null, tagIds: [], timeSpentOnDay: {}
    }, extra || {});
    const daysBetween = (from, to) => {
      const out = []; const d = new Date(`${from}T00:00:00`);
      while (toLocalDate(d) <= to) { out.push(toLocalDate(d)); d.setDate(d.getDate() + 1); }
      return out;
    };
    // Gym on Mon/Wed/Fri. Feb 20 left open (a miss the host kept), Feb 25 never
    // created (a miss only the schedule reveals), and today's still to do.
    const gym = () => daysBetween('2026-01-05', TODAY)
      .filter(d => [1, 3, 5].includes(new Date(`${d}T00:00:00`).getDay()) && d !== '2026-02-25')
      .map(d => occ('gym', 'Gym', d, d !== '2026-02-20' && d !== TODAY));
    const old = () => daysBetween('2026-01-05', '2026-01-20').map(d => occ('old', 'Old habit', d, true));
    const build = (tasks, weeks) => window.buildHabits(window.buildTaskContext(tasks, [], []), { today: TODAY, weeks });

    beforeEach(() => {
      window.setSetting('weekStartsOn', 1);
      window.setSetting('habitSource', 'repeat');
    });
    afterEach(() => {
      ['weekStartsOn', 'habitSource', 'habitsTab', 'excludedProjects', 'summaryFormat']
        .forEach(k => window.setSetting(k, window.DEFAULT_SETTINGS[k]));
    });

    it('works out the schedule and tells done, missed, due today and unscheduled apart', () => {
      const h = build(gym(), 4).habits[0];
      expect(h.name).toBe('Gym');
      expect(h.weekdays).toEqual([1, 3, 5]);
      const state = (d) => h.days.find(x => x.date === d).state;
      expect(state('2026-02-18')).toBe('done');
      expect(state('2026-02-20')).toBe('missed');
      expect(state('2026-02-25')).toBe('missed');
      expect(state('2026-02-24')).toBe('off');
      expect(state(TODAY)).toBe('today');
      expect(h.days[0].date).toBe('2026-02-09'); // four calendar weeks, from Monday
      expect(h.days).toHaveLength(24);
    });

    it('counts streak, best run, completion rate and the weekly rates', () => {
      const h = build(gym(), 4).habits[0];
      expect(h.streak).toBe(2);      // Feb 27, Mar 2; today is not a miss yet
      expect(h.best).toBe(5);        // Feb 9 – 18
      expect(h.done).toBe(8);
      expect(h.due).toBe(10);
      expect(h.rate).toBeCloseTo(0.8);
      expect(h.weekly.map(w => `${w.done}/${w.due}`)).toEqual(['3/3', '2/3', '2/3', '1/1']);
    });

    it('stops counting misses once a habit is no longer repeated', () => {
      const res = build([...gym(), ...old()], 12);
      expect(res.habits.map(h => h.name)).toEqual(['Gym', 'Old habit']);
      const o = res.habits[1];
      expect(o.ended).toBe(true);
      expect(o.rate).toBe(1);
      expect(o.days.filter(d => d.date > '2026-01-20').every(d => d.state === 'off')).toBe(true);
    });

    it('falls back to titles, and then needs four days before calling it a habit', () => {
      const plain = (title, days) => days.map(d => Object.assign(occ('x', title, d, true), { repeatCfgId: undefined, id: `${title}-${d}` }));
      const res = build([
        ...plain('Read', ['2026-03-01', '2026-03-02', '2026-03-03', TODAY]),
        ...plain('Call mum', ['2026-02-01', '2026-02-08', '2026-02-15'])
      ], 4);
      expect(res.usedRepeatId).toBe(false);
      expect(res.habits.map(h => h.name)).toEqual(['Read']);
    });

    it('follows Settings › Data & Filtering exclusions', () => {
      window.setSetting('excludedProjects', ['Health']);
      const tasks = gym().map(t => Object.assign(t, { projectId: 'hp' }));
      const res = window.buildHabits(window.buildTaskContext(tasks, [{ id: 'hp', title: 'Health' }], []), { today: TODAY, weeks: 4 });
      expect(res.habits).toHaveLength(0);
    });

    it('is off by default, and Settings turns the tab on and off', () => {
      expect(window.DEFAULT_SETTINGS.habitsTab).toBe(false);
      const btn = document.getElementById('tab-btn-habits');
      expect(btn.classList.contains('hidden')).toBe(true);
      window.switchTab('habits');
      expect(window.getActiveViewNode().key).toBe('dashboard');

      window.setSetting('habitsTab', true);
      expect(btn.classList.contains('hidden')).toBe(false);
      window.switchTab('habits');
      expect(window.getActiveViewNode().key).toBe('habits');
      expect(document.getElementById('view-habits').classList.contains('hidden')).toBe(false);

      window.setSetting('habitsTab', false);
      expect(btn.classList.contains('hidden')).toBe(true);
      expect(window.getActiveViewNode().key).toBe('dashboard');
    });

    it('offers the toggle in Settings › Appearance and validates the remembered range', () => {
      const row = window.SETTINGS_SECTIONS.find(sec => sec.id === 'appearance').rows
        .find(r => r.controls.some(c => c.key === 'habitsTab'));
      expect(row.controls[0].type).toBe('toggle');
      window.importSettings(JSON.stringify({ habitsWeeksLast: '9', tabLast: 'habits' }));
      expect(window.getSetting('habitsWeeksLast')).toBe('');
      expect(window.getSetting('tabLast')).toBe('habits');
    });

    it('draws a row per habit with SVG cells, names as text, and the trend', () => {
      const dayAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return toLocalDate(d); };
      const name = '<img src=x onerror="window.__pwned=1">';
      const tasks = [];
      for (let n = 1; n <= 30; n++) if (n !== 3) tasks.push(occ('s', name, dayAgo(n), true));
      window.setSetting('habitsTab', true);
      window.processData(tasks, [], []);
      window.switchTab('habits');
      const rows = document.querySelectorAll('#hb-list .hb-row');
      expect(rows).toHaveLength(1);
      expect(rows[0].querySelector('.hb-pick').textContent).toBe(name);
      expect(document.querySelector('#view-habits img')).toBeNull();
      const rects = rows[0].querySelectorAll('svg rect');
      expect(rects.length).toBeGreaterThan(70);
      rects.forEach(r => expect(r.firstChild.nodeName.toLowerCase()).toBe('title'));
      expect(rows[0].textContent).toContain('2 days'); // streak back to the miss three days ago
      expect(document.getElementById('hb-trend-title').textContent).toContain(name);
      expect(document.querySelectorAll('#hb-trend rect').length).toBeGreaterThan(0);

      document.querySelectorAll('#hb-span-toggle button')[0].click();
      expect(window.getSetting('habitsWeeksLast')).toBe('4');
      expect(window.latestHabits.weeks).toBe(4);
    });

    it('says so when there are no repeating tasks', () => {
      window.setSetting('habitsTab', true);
      window.processData([], [], []);
      window.switchTab('habits');
      expect(document.getElementById('hb-list').textContent).toContain('No repeating tasks');
      expect(document.getElementById('hb-trend-card').classList.contains('hidden')).toBe(true);
    });

    it('exports the habits as a summary and as CSV', () => {
      const dayAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return toLocalDate(d); };
      const tasks = [];
      for (let n = 1; n <= 20; n++) tasks.push(occ('w', 'Walk', dayAgo(n), true));
      window.setSetting('habitsTab', true);
      window.processData(tasks, [], []);
      window.switchTab('habits');
      const text = window.buildTextSummary('habits');
      expect(text).toContain('Habits');
      expect(text).toContain('Walk: 100% completed, streak 20 days');
      window.setSetting('summaryFormat', 'csv');
      window.processData(tasks, [], []);
      window.switchTab('habits');
      const csv = window.buildTextSummary('habits');
      expect(csv.split('\n')[0]).toBe('Habit,Done,Scheduled,Completed,Current streak,Best streak');
      expect(csv).toContain('Walk,');
    });
  });

  describe('Heatmap', () => {
    // A day inside the default 365-day span, offset back from today so the tests
    // do not drift as the calendar moves.
    const dayAgo = (n) => {
      const d = new Date();
      d.setDate(d.getDate() - n);
      return toLocalDate(d);
    };

    const hmProjects = [{ id: 'p1', title: 'Alpha' }, { id: 'p2', title: 'Beta' }];
    const hmTags = [{ id: 'tg1', title: 'Deep Work' }];

    const hmTasks = () => ([
      {
        id: 'h1', parentId: null, title: 'Write spec', isDone: true,
        doneOn: new Date(`${dayAgo(2)}T14:00:00`).getTime(),
        projectId: 'p1', tagIds: ['tg1'],
        timeSpentOnDay: { [dayAgo(2)]: 7200000, [dayAgo(5)]: 3600000 }
      },
      {
        id: 'h2', parentId: null, title: 'Fix build', isDone: false,
        projectId: 'p2', tagIds: [],
        timeSpentOnDay: { [dayAgo(2)]: 1800000 }
      }
    ]);

    const ctxFor = (tasks) => window.buildTaskContext(tasks, hmProjects, hmTags);

    const seriesFor = (tasks, opts) => window.buildHeatmapSeries(ctxFor(tasks), Object.assign({
      from: dayAgo(10), to: dayAgo(0), dim: 'total', metric: 'time'
    }, opts || {}));

    describe('Aggregation', () => {
      // The reason buildTaskContext exists. Two passes over the same tasks that
      // apply the filtering rules separately will drift; this is the guard.
      it('total tracked time matches what processData reports for the same range', () => {
        const tasks = hmTasks();
        const preset = document.getElementById('date-preset');
        preset.value = 'custom';
        preset.dispatchEvent(new Event('change'));
        document.getElementById('date-from').value = dayAgo(10);
        document.getElementById('date-to').value = dayAgo(0);
        window.processData(tasks, hmProjects, hmTags);

        const series = seriesFor(tasks);
        expect(series.total).toBe(window.latestMetrics.totalTimeSpent);
        expect(series.total).toBe(7200000 + 3600000 + 1800000);
      });

      it('keeps a dense day axis so the calendar has no holes', () => {
        const series = seriesFor(hmTasks());
        expect(series.days.length).toBe(11);
        expect(series.days).toEqual(window.getDatesInRange(dayAgo(10), dayAgo(0)));
        // Days with nothing logged are still columns, they are just zero.
        expect(series.rows[0].cells.length).toBe(11);
        expect(series.rows[0].cells.filter(v => v === 0).length).toBe(9);
      });

      it('spans a spring-forward boundary without losing or gaining a day', () => {
        const series = window.buildHeatmapSeries(ctxFor([]), {
          from: '2026-03-01', to: '2026-03-31', dim: 'total', metric: 'time'
        });
        expect(series.days.length).toBe(31);
        expect(series.days[series.days.length - 1]).toBe('2026-03-31');
      });

      it('honours the minimum entry length, and a filtered day reads as empty not zero-bucket', () => {
        window.setSetting('minEntryMs', 3600000); // 1 minute entries dropped
        const series = seriesFor(hmTasks());
        // h2's 30-minute entry is below the threshold and disappears entirely.
        expect(series.total).toBe(7200000 + 3600000);
        window.setSetting('minEntryMs', 0);
      });

      it('drops excluded projects before anything is counted', () => {
        window.setSetting('excludedProjects', ['Beta']);
        const series = seriesFor(hmTasks());
        expect(series.total).toBe(7200000 + 3600000);
        window.setSetting('excludedProjects', []);
      });

      it('places overdue on the due day rather than carrying it forward', () => {
        const tasks = [{
          id: 'o1', parentId: null, title: 'Slipped', isDone: false,
          dueDay: dayAgo(6), timeSpentOnDay: {}
        }];
        const series = seriesFor(tasks, { metric: 'overdue' });
        expect(series.total).toBe(1);
        expect(series.activeDays).toBe(1);
        expect(series.rows[0].cells[series.days.indexOf(dayAgo(6))]).toBe(1);
      });

      it('splits a multi-tag task across every tag row, as the pie chart does', () => {
        const tasks = [{
          id: 'm1', parentId: null, title: 'Shared', isDone: false, projectId: 'p1',
          tagIds: ['tg1', 'tg2'], timeSpentOnDay: { [dayAgo(1)]: 3600000 }
        }];
        const series = seriesFor(tasks, { dim: 'tag' });
        expect(series.rows.length).toBe(2);
        series.rows.forEach(r => expect(r.total).toBe(3600000));
        // Row totals therefore exceed the grand total — that is the tag semantics.
        expect(series.total).toBe(7200000);
      });

      it('caps rows and sums the remainder into one Other row', () => {
        const projects = [];
        const tasks = [];
        for (let i = 0; i < 8; i++) {
          projects.push({ id: `pp${i}`, title: `Project ${i}` });
          tasks.push({
            id: `tt${i}`, parentId: null, title: `T${i}`, isDone: false, projectId: `pp${i}`,
            tagIds: [], timeSpentOnDay: { [dayAgo(1)]: (i + 1) * 600000 }
          });
        }
        const ctx = window.buildTaskContext(tasks, projects, []);
        const series = window.buildHeatmapSeries(ctx, {
          from: dayAgo(10), to: dayAgo(0), dim: 'project', metric: 'time', maxRows: 3
        });
        expect(series.rows.length).toBe(4);
        const other = series.rows[series.rows.length - 1];
        expect(other.isOther).toBe(true);
        expect(other.label).toBe('Other (5)');
        // Nothing is lost: the kept rows plus Other still equal the grand total.
        expect(series.rows.reduce((s, r) => s + r.total, 0)).toBe(series.total);
        // The busiest rows are the ones kept, whatever the display order.
        expect(other.total).toBe((1 + 2 + 3 + 4 + 5) * 600000);
      });

      it('keeps the busiest rows even when the display order is by name', () => {
        const projects = [
          { id: 'z', title: 'Zulu' }, { id: 'a', title: 'Alpha' }, { id: 'm', title: 'Mike' }
        ];
        const tasks = [
          { id: '1', title: 'a', projectId: 'z', tagIds: [], timeSpentOnDay: { [dayAgo(1)]: 9000000 } },
          { id: '2', title: 'b', projectId: 'a', tagIds: [], timeSpentOnDay: { [dayAgo(1)]: 60000 } },
          { id: '3', title: 'c', projectId: 'm', tagIds: [], timeSpentOnDay: { [dayAgo(1)]: 7200000 } }
        ];
        const series = window.buildHeatmapSeries(window.buildTaskContext(tasks, projects, []), {
          from: dayAgo(10), to: dayAgo(0), dim: 'project', metric: 'time', maxRows: 2, rowSort: 'name'
        });
        const labels = series.rows.map(r => r.label);
        expect(labels).toEqual(['Mike', 'Zulu', 'Other (1)']);
      });

      it('groups habits by repeatCfgId when the host sends it', () => {
        const tasks = [
          { id: 'r1', title: 'Morning review', repeatCfgId: 'rc1', isDone: true,
            doneOn: new Date(`${dayAgo(1)}T09:00:00`).getTime(), tagIds: [], timeSpentOnDay: {} },
          { id: 'r2', title: 'Morning review', repeatCfgId: 'rc1', isDone: true,
            doneOn: new Date(`${dayAgo(3)}T09:00:00`).getTime(), tagIds: [], timeSpentOnDay: {} },
          { id: 'r3', title: 'One-off', isDone: true,
            doneOn: new Date(`${dayAgo(2)}T09:00:00`).getTime(), tagIds: [], timeSpentOnDay: {} }
        ];
        const series = seriesFor(tasks, { dim: 'habit', metric: 'completed' });
        // The one-off has no repeat id, so it is not a habit.
        expect(series.rows.length).toBe(1);
        expect(series.rows[0].label).toBe('Morning review');
        expect(series.rows[0].total).toBe(2);
      });

      it('falls back to titles when no task carries a repeat id', () => {
        const tasks = [
          { id: 'r1', title: 'Standup', isDone: true,
            doneOn: new Date(`${dayAgo(1)}T09:00:00`).getTime(), tagIds: [], timeSpentOnDay: {} },
          { id: 'r2', title: 'Standup', isDone: true,
            doneOn: new Date(`${dayAgo(3)}T09:00:00`).getTime(), tagIds: [], timeSpentOnDay: {} }
        ];
        const series = seriesFor(tasks, { dim: 'habit', metric: 'completed' });
        expect(series.rows.length).toBe(1);
        expect(series.rows[0].total).toBe(2);
      });

      it('reports the busiest day, not the busiest cell', () => {
        // Two projects working four hours each on one day is an eight-hour day.
        const projects = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
        const tasks = [
          { id: '1', title: 'a', projectId: 'a', tagIds: [], timeSpentOnDay: { [dayAgo(1)]: 14400000 } },
          { id: '2', title: 'b', projectId: 'b', tagIds: [], timeSpentOnDay: { [dayAgo(1)]: 14400000 } }
        ];
        const series = window.buildHeatmapSeries(window.buildTaskContext(tasks, projects, []), {
          from: dayAgo(10), to: dayAgo(0), dim: 'project', metric: 'time'
        });
        expect(series.max).toBe(14400000);        // the largest single cell
        expect(series.busiestDay).toBe(28800000); // what a reader means by the phrase
      });

      it('reports no current streak when the range ended before today', () => {
        // "Follow the period above" pointed at a range in the past: the final run
        // inside it is history, not a streak the user is currently on.
        const series = window.buildHeatmapSeries(ctxFor([{
          id: 'p', title: 'Past', tagIds: [], timeSpentOnDay: { '2026-01-30': 3600000, '2026-01-31': 3600000 }
        }]), { from: '2026-01-01', to: '2026-01-31', dim: 'total', metric: 'time' });
        expect(series.streak.longest).toBe(2);
        expect(series.streak.current).toBe(0);
      });

      it('flags that habit rows fell back to titles', () => {
        const withRepeat = seriesFor([{
          id: 'r', title: 'Review', repeatCfgId: 'rc', isDone: true,
          doneOn: new Date(`${dayAgo(1)}T09:00:00`).getTime(), tagIds: [], timeSpentOnDay: {}
        }], { dim: 'habit', metric: 'completed' });
        expect(withRepeat.usedRepeatId).toBe(true);

        // Without the field the grid is *full*, not empty — every task becomes its
        // own habit — so the substitution has to be reported explicitly.
        const withoutRepeat = seriesFor([{
          id: 'r', title: 'Review', isDone: true,
          doneOn: new Date(`${dayAgo(1)}T09:00:00`).getTime(), tagIds: [], timeSpentOnDay: {}
        }], { dim: 'habit', metric: 'completed' });
        expect(withoutRepeat.usedRepeatId).toBe(false);
        expect(withoutRepeat.rows.length).toBe(1);
      });

      it('counts streaks up to today, not to the end of the range', () => {
        // Active yesterday and today; the range runs on into the future.
        const future = new Date();
        future.setDate(future.getDate() + 5);
        const tasks = [{
          id: 's1', title: 'Streak', tagIds: [],
          timeSpentOnDay: { [dayAgo(0)]: 3600000, [dayAgo(1)]: 3600000 }
        }];
        const series = window.buildHeatmapSeries(ctxFor(tasks), {
          from: dayAgo(5), to: toLocalDate(future), dim: 'total', metric: 'time'
        });
        // The empty days after today must not read as a broken streak.
        expect(series.streak.current).toBe(2);
        expect(series.streak.longest).toBe(2);
      });
    });

    describe('Binning', () => {
      it('one outlier does not flatten every other day (quantile)', () => {
        const values = [1, 2, 3, 4, 5, 6, 7, 8, 1000];
        const edges = window.computeBinEdges(values, 'quantile', 5, 0);
        const buckets = values.map(v => window.bucketOf(v, edges));
        // Linear binning would put everything but the outlier in bucket 0.
        expect(new Set(buckets).size).toBeGreaterThan(2);
        expect(window.bucketOf(1000, edges)).toBe(4);
      });

      it('linear binning is available and does exactly that', () => {
        const edges = window.computeBinEdges([1, 2, 3, 4, 100], 'linear', 5, 0);
        expect(edges).toEqual([20, 40, 60, 80]);
        expect(window.bucketOf(1, edges)).toBe(0);
        expect(window.bucketOf(100, edges)).toBe(4);
      });

      it('zero is never a colour bucket', () => {
        const edges = window.computeBinEdges([1, 2, 3], 'linear', 5, 0);
        expect(window.bucketOf(0, edges)).toBe(-1);
        expect(window.bucketOf(-1, edges)).toBe(-1);
        expect(window.bucketOf(0.5, edges)).toBe(0);
      });

      it('drops tied quantile edges rather than giving two steps the same meaning', () => {
        // Every active day has exactly three tasks: four identical quantile edges.
        expect(window.computeBinEdges([3, 3, 3, 3, 3, 3], 'quantile', 5, 0)).toEqual([]);

        // The punchcard shape: mostly ones, with one busy hour.
        const spiky = [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 35];
        const edges = window.computeBinEdges(spiky, 'quantile', 5, 0);
        expect(edges).toEqual([...new Set(edges)].sort((a, b) => a - b));
        // The busy hour still separates from the ones, which linear-over-max
        // would not manage: its edges would be 7/14/21/28.
        expect(window.bucketOf(35, edges)).toBeGreaterThan(window.bucketOf(1, edges));
      });

      it('the goal scale bins against the target, not the range maximum', () => {
        const edges = window.computeBinEdges([1000, 2000], 'goal', 4, 8000);
        expect(edges).toEqual([2000, 4000, 6000]);
      });

      it('returns no edges when there is nothing above zero', () => {
        expect(window.computeBinEdges([0, 0], 'quantile', 5, 0)).toEqual([]);
        expect(window.computeBinEdges([], 'linear', 5, 0)).toEqual([]);
      });
    });

    describe('Ramps', () => {
      it('samples a ramp to any requested number of steps', () => {
        const stops = ['#000000', '#ffffff'];
        expect(window.sampleRamp(stops, 3)).toEqual(['#000000', '#808080', '#ffffff']);
        expect(window.sampleRamp(stops, 9).length).toBe(9);
      });

      it('keeps the empty cell distinct from the lowest step in every palette', () => {
        // Otherwise "no data" and "barely any data" look identical, and the grid
        // silently overstates its own coverage. Distance, not brightness: on a
        // light ground the two are deliberately close in luminance and separated
        // by hue, which is how a calendar heatmap normally reads.
        const rgb = (hex) => {
          const n = parseInt(hex.slice(1), 16);
          return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
        };
        const distance = (a, b) => Math.sqrt(rgb(a).reduce((s, v, i) => s + (v - rgb(b)[i]) ** 2, 0));
        ['default', 'colorblind', 'mono', 'contrast'].forEach(p => {
          window.setSetting('palette', p);
          ['light', 'dark'].forEach(theme => {
            window.setSetting('theme', theme);
            const ramp = window.getHeatmapRamp(5);
            expect(distance(ramp.empty, ramp.colors[0]),
              `${p}/${theme} empty vs first step`).toBeGreaterThan(40);
          });
        });
        window.setSetting('palette', 'default');
        window.setSetting('theme', 'auto');
      });
    });

    describe('Punchcard', () => {
      it('buckets completions by weekday and local hour', () => {
        const when = new Date(`${dayAgo(1)}T14:30:00`);
        const tasks = [{ id: 'p', title: 'Done', isDone: true, doneOn: when.getTime(), tagIds: [], timeSpentOnDay: {} }];
        const punch = window.buildPunchcard(ctxFor(tasks), dayAgo(3), dayAgo(0));
        expect(punch.total).toBe(1);
        expect(punch.cells[when.getDay()][14]).toBe(1);
      });

      it('ignores completions outside the span', () => {
        const tasks = [{
          id: 'p', title: 'Done', isDone: true,
          doneOn: new Date(`${dayAgo(40)}T10:00:00`).getTime(), tagIds: [], timeSpentOnDay: {}
        }];
        const punch = window.buildPunchcard(ctxFor(tasks), dayAgo(3), dayAgo(0));
        expect(punch.total).toBe(0);
      });
    });

    describe('Rendering', () => {
      const renderWith = (tasks) => {
        window.processData(tasks, hmProjects, hmTags);
        window.renderHeatmap();
      };

      it('draws the calendar as SVG rects, not CSS backgrounds', () => {
        // The pie chart had to be rebuilt for exactly this reason: print engines
        // drop background-color, so a div grid prints blank.
        renderWith(hmTasks());
        const svg = document.querySelector('#hm-grid svg');
        expect(svg).not.toBeNull();
        const rects = svg.querySelectorAll('rect');
        expect(rects.length).toBeGreaterThan(300); // a year of days
        expect(rects[0].getAttribute('fill')).toMatch(/^#[0-9a-f]{6}$/i);
      });

      it('bins matrix cells against the totals it actually paints', () => {
        // A matrix column covers a week on a long span. Binning those week totals
        // against thresholds derived from single days puts nearly every cell in
        // the top bucket and paints the grid one flat colour.
        const projects = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
        const tasks = [];
        window.getDatesInRange(dayAgo(300), dayAgo(1)).forEach((day, i) => {
          tasks.push({
            id: `t${i}`, title: `T${i}`, projectId: i % 2 ? 'a' : 'b', tagIds: [],
            timeSpentOnDay: { [day]: 3600000 + (i % 5) * 1800000 }
          });
        });
        window.processData(tasks, projects, []);
        window.switchTab('heatmap');
        window.setHeatmapDim('project');

        const fills = {};
        document.querySelectorAll('#hm-grid svg rect').forEach(r => {
          const f = r.getAttribute('fill');
          fills[f] = (fills[f] || 0) + 1;
        });
        const painted = Object.values(fills);
        const busiest = Math.max(...painted);
        // No single colour may swallow the grid; before the fix one held ~88%.
        expect(busiest / painted.reduce((a, b) => a + b, 0)).toBeLessThan(0.6);
        expect(Object.keys(fills).length).toBeGreaterThan(3);
        window.setHeatmapDim('total');
      });

      it('draws the legend as SVG rects so it survives printing', () => {
        renderWith(hmTasks());
        const rects = document.querySelectorAll('#hm-legend svg rect');
        // Empty plus one per colour step.
        expect(rects.length).toBeGreaterThan(1);
        expect(rects[0].getAttribute('fill')).toMatch(/^#[0-9a-f]{6}$/i);
        expect(rects[0].querySelector('title').textContent).toBe('No data');
        expect(document.querySelector('#hm-legend span[style*="background"]')).toBeNull();
      });

      it('ignores the daily goal scale while the goal itself is switched off', () => {
        window.setSetting('heatmapScale', 'goal');
        window.setSetting('dailyTimeGoalOn', false);
        window.switchTab('heatmap');
        renderWith(hmTasks());
        const offFills = new Set(Array.from(document.querySelectorAll('#hm-grid svg rect'))
          .map(r => r.getAttribute('fill')));
        // Falls through to quantile rather than binning against an unused default.
        expect(offFills.size).toBeGreaterThan(1);
        window.setSetting('heatmapScale', 'quantile');
      });

      it('gives every cell a <title> for the tooltip and the screen reader', () => {
        renderWith(hmTasks());
        const rect = document.querySelector('#hm-grid svg rect');
        const title = rect.querySelector('title');
        expect(title).not.toBeNull();
        expect(title.textContent).toContain('—');
      });

      it('renders a row per entity in the matrix, with the label as text', () => {
        renderWith(hmTasks());
        window.setHeatmapDim('project');
        const texts = Array.from(document.querySelectorAll('#hm-grid svg text'))
          .map(t => t.textContent);
        expect(texts).toContain('Alpha');
        expect(texts).toContain('Beta');
        window.setHeatmapDim('total');
      });

      it('never lets a hostile project name reach the DOM as markup', () => {
        const evil = '<img src=x onerror="window.__hm_pwned=1">';
        const projects = [{ id: 'px', title: evil }];
        const tasks = [{
          id: 'tx', parentId: null, title: 'x', projectId: 'px', tagIds: [],
          timeSpentOnDay: { [dayAgo(1)]: 3600000 }
        }];
        window.processData(tasks, projects, []);
        window.setHeatmapDim('project');
        expect(window.__hm_pwned).toBeUndefined();
        expect(document.querySelector('#hm-grid img')).toBeNull();
        const labels = Array.from(document.querySelectorAll('#hm-grid svg text')).map(t => t.textContent);
        // Truncated for display, but still text — never parsed.
        expect(labels.some(l => l.startsWith('<img'))).toBe(true);
        window.setHeatmapDim('total');
      });

      it('shows an empty state rather than a grid of nothing', () => {
        renderWith([]);
        expect(document.querySelector('#hm-grid svg')).toBeNull();
        expect(document.querySelector('#hm-grid .hm-empty').textContent).toContain('No data');
      });

      it('defers the repaint while the tab is hidden, and settles it on the way in', () => {
        window.switchTab('dashboard');
        document.getElementById('hm-grid').innerHTML = '';
        // The refresh path must not pay for a year of aggregation nobody is looking at.
        window.processData(hmTasks(), hmProjects, hmTags);
        expect(document.querySelector('#hm-grid svg')).toBeNull();
        window.switchTab('heatmap');
        expect(document.querySelector('#hm-grid svg')).not.toBeNull();
      });

      it('reports coverage and streaks alongside the grid', () => {
        renderWith(hmTasks());
        const labels = Array.from(document.querySelectorAll('#hm-stats .hm-stat-label'))
          .map(el => el.textContent);
        expect(labels).toContain('Active days');
        expect(labels).toContain('Current streak');
        expect(labels).toContain('Longest streak');
      });

      it('hides the punchcard when the setting is off', () => {
        window.switchTab('heatmap'); // the deferred repaint only runs for a visible tab
        renderWith(hmTasks());
        expect(document.getElementById('hm-punch-card').classList.contains('hidden')).toBe(false);
        window.setSetting('heatmapPunchcard', false);
        expect(document.getElementById('hm-punch-card').classList.contains('hidden')).toBe(true);
        window.setSetting('heatmapPunchcard', true);
      });

      it('warns when a long span is being drawn without the archive', () => {
        window.setSetting('includeArchived', false);
        renderWith(hmTasks());
        const note = document.getElementById('hm-note');
        expect(note.classList.contains('hidden')).toBe(false);
        expect(note.textContent).toContain('Archived tasks are excluded');
        window.setSetting('includeArchived', true);
      });
    });

    describe('Range', () => {
      it('keeps its own span instead of following the header period', () => {
        // The header defaults to Today; the heatmap must not be one square.
        const range = window.resolveHeatmapRange();
        expect(range.followsPeriod).toBe(false);
        expect(window.getDatesInRange(range.from, range.to).length).toBe(365);
      });

      it('follows the header period when the span is set to zero', () => {
        window.setSetting('heatmapSpan', 0);
        const preset = document.getElementById('date-preset');
        preset.value = 'custom';
        preset.dispatchEvent(new Event('change'));
        document.getElementById('date-from').value = '2026-01-01';
        document.getElementById('date-to').value = '2026-01-31';
        window.processData([], [], []);
        const range = window.resolveHeatmapRange();
        expect(range.followsPeriod).toBe(true);
        expect(range.from).toBe('2026-01-01');
        expect(range.to).toBe('2026-01-31');
        window.setSetting('heatmapSpan', 365);
      });
    });

    describe('Tab integration', () => {
      it('switchTab reaches the heatmap and marks its button active', () => {
        window.switchTab('heatmap');
        expect(document.getElementById('view-heatmap').classList.contains('hidden')).toBe(false);
        expect(document.getElementById('tab-btn-heatmap').classList.contains('active')).toBe(true);
        expect(window.getSetting('tabLast')).toBe('heatmap');
      });

      it('a stored heatmap tab survives a reload instead of throwing', () => {
        // The bug CLAUDE.md records: an unvalidated tab id threw inside switchTab
        // during init and took the whole dashboard down.
        window.importSettings(JSON.stringify({ tabMode: 'pin', tabPinned: 'heatmap' }));
        expect(window.getSetting('tabPinned')).toBe('heatmap');
        expect(() => window.switchTab(window.getSetting('tabPinned'))).not.toThrow();
        expect(document.getElementById('view-heatmap').classList.contains('hidden')).toBe(false);
      });

      it('carries each picker\'s selected option into the exported image', () => {
        // A <select> driven by `.value` sets a property, not markup, and
        // cloneNode copies markup — so the export used to show every picker on
        // its first option, captioning the image with the wrong measure.
        window.processData(hmTasks(), hmProjects, hmTags);
        window.switchTab('heatmap');
        const sel = document.getElementById('hm-metric-select');
        sel.value = 'completed';
        sel.dispatchEvent(new Event('change'));

        const node = document.getElementById('view-heatmap');
        const clone = node.cloneNode(true);
        window.syncClonedSelects(node, clone);
        const clonedSel = clone.querySelector('#hm-metric-select');
        const marked = Array.from(clonedSel.options).filter(o => o.hasAttribute('selected'));
        expect(marked.length).toBe(1);
        expect(marked[0].value).toBe('completed');
      });

      it('getActiveViewNode identifies the heatmap tab, so exports do not report the Dashboard', () => {
        window.switchTab('heatmap');
        const active = window.getActiveViewNode();
        expect(active.key).toBe('heatmap');
        expect(active.label).toBe('Heatmap');
        expect(window.buildExportFilename(active.label, 'png')).toContain('heatmap');
      });

      it('the text summary reports coverage rather than transcribing the grid', () => {
        window.processData(hmTasks(), hmProjects, hmTags);
        window.switchTab('heatmap');
        const text = window.buildTextSummary('heatmap');
        expect(text).toContain('Active days');
        expect(text).toContain('Current streak');
        expect(text.split('\n').length).toBeLessThan(20);
      });

      it('the CSV export is entity down, days across, and keeps the formula guard', () => {
        const projects = [{ id: 'pe', title: '=cmd|calc' }];
        const tasks = [{
          id: 'te', parentId: null, title: 'x', projectId: 'pe', tagIds: [],
          timeSpentOnDay: { [dayAgo(1)]: 3600000 }
        }];
        // summaryFormat first: setSetting re-processes from the cached task list,
        // which in a test is empty because processData is driven directly.
        window.setSetting('summaryFormat', 'csv');
        window.processData(tasks, projects, []);
        window.setHeatmapDim('project');
        const csv = window.buildTextSummary('heatmap');
        const rows = csv.split('\n');
        expect(rows[0].startsWith('Project')).toBe(true);
        // A leading '=' is neutered by the apostrophe, and the cell is quoted
        // because it also contains a comma-free but quotable payload.
        expect(csv).toContain("'=cmd|calc");
        expect(rows.length).toBe(2);
        window.setSetting('summaryFormat', 'slack');
        window.setHeatmapDim('total');
      });
    });

    describe('Settings', () => {
      it('exposes a Heatmap section whose controls all validate', () => {
        const section = window.SETTINGS_SECTIONS.find(s => s.id === 'heatmap');
        expect(section).toBeDefined();
        section.rows.forEach(row => row.controls.forEach(ctrl => {
          expect(window.DEFAULT_SETTINGS[ctrl.key]).toBeDefined();
        }));
      });

      it('clamps the free-form heatmap numbers instead of trusting the file', () => {
        window.importSettings(JSON.stringify({ heatmapBuckets: 99, heatmapMaxRows: -4 }));
        expect(window.getSetting('heatmapBuckets')).toBe(9);
        expect(window.getSetting('heatmapMaxRows')).toBe(1);
      });

      it('rejects a heatmap dimension that is not on the list', () => {
        window.importSettings(JSON.stringify({ heatmapDimPinned: 'everything' }));
        expect(window.getSetting('heatmapDimPinned')).toBe('total');
      });
    });
  });

  // ==========================================================
  // Translations (issue #23): Super Productivity's plugin i18n behind a
  // cached, synchronous t(). The host is faked below the way the real one
  // behaves: translate() returns a Promise inside the iframe and echoes the
  // key back when it has no text for it.
  // ==========================================================
  describe('Translations', () => {
    const enJson = JSON.parse(readFileSync(resolve(__dirname, '../sp-dashboard/i18n/en.json'), 'utf8'));
    const flatten = (obj, prefix = '', out = {}) => {
      Object.keys(obj).forEach(k => {
        const key = prefix ? `${prefix}.${k}` : k;
        if (obj[k] && typeof obj[k] === 'object') flatten(obj[k], key, out);
        else out[key] = obj[k];
      });
      return out;
    };
    const EN = flatten(enJson);
    const PLURAL_BASES = new Set(Object.keys(EN).filter(k => k.endsWith('.other')).map(k => k.slice(0, -6)));
    const isKnownKey = (k) => EN[k] !== undefined || PLURAL_BASES.has(k);
    // The whole page except the English dictionary itself.
    const pageWithoutDictionary = html.slice(0, html.indexOf('I18N_EN:BEGIN')) + html.slice(html.indexOf('I18N_EN:END'));

    // A fake host: prefixes every English string with the language code.
    const fakeHost = (initialLang, overrides = {}) => {
      const state = { lang: initialLang, hooks: {} };
      const host = {
        state,
        translate: vi.fn(async (key) => {
          if (Object.prototype.hasOwnProperty.call(overrides, key)) return overrides[key];
          return EN[key] !== undefined ? `[${state.lang}] ${EN[key]}` : key;
        }),
        getCurrentLanguage: vi.fn(async () => state.lang),
        registerHook: vi.fn(async (hook, fn) => { state.hooks[hook] = fn; }),
        // Earlier tests leave their 500 ms bootstrap timers behind; with a host
        // present those call getTasks(). Never settling keeps them from
        // re-rendering mid-test or logging a fetch error.
        getTasks: () => new Promise(() => {})
      };
      window.PluginAPI = host;
      return host;
    };

    const todayStr = () => toLocalDate(new Date());
    const sampleTasks = () => [
      { id: 'a', parentId: null, title: 'Build homepage', isDone: true, doneOn: Date.now(),
        projectId: 'p1', tagIds: [], timeSpentOnDay: { [todayStr()]: 3600000 } },
      { id: 'b', parentId: null, title: 'Loose end', isDone: false,
        projectId: null, tagIds: [], timeSpentOnDay: { [todayStr()]: 1800000 } }
    ];
    const sampleProjects = [{ id: 'p1', title: 'Website' }];

    afterEach(() => { delete window.PluginAPI; });

    it('ships the same English in en.json and in index.html', () => {
      expect(window.I18N_EN).toEqual(enJson);
    });

    it('gives every tagged element a known key whose English matches the markup', () => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const tagged = doc.querySelectorAll('[data-i18n]');
      expect(tagged.length).toBeGreaterThan(50);
      tagged.forEach(el => {
        const key = el.getAttribute('data-i18n');
        expect(EN[key], `unknown key ${key}`).toBeDefined();
        expect(el.textContent.trim(), key).toBe(EN[key]);
      });
      doc.querySelectorAll('[data-i18n-title]').forEach(el => {
        const key = el.getAttribute('data-i18n-title');
        expect(EN[key], `unknown key ${key}`).toBeDefined();
        expect(el.getAttribute('title'), key).toBe(EN[key]);
      });
    });

    it('uses only keys that exist, and every key in en.json is used', () => {
      const used = new Set();
      const keyPattern = /['"`]((?:[A-Z][A-Z0-9_]*\.)+[A-Za-z][A-Za-z0-9_]*)['"`]/g;
      let m;
      while ((m = keyPattern.exec(pageWithoutDictionary)) !== null) used.add(m[1]);
      const unknown = [...used].filter(k => !isKnownKey(k));
      expect(unknown).toEqual([]);

      const unused = Object.keys(EN).filter(k => {
        const base = k.replace(/\.(zero|one|two|few|many|other)$/, '');
        return !used.has(k) && !used.has(base);
      });
      expect(unused).toEqual([]);
    });

    it('labels every settings option with a known key', () => {
      window.SETTINGS_SECTIONS.forEach(section => {
        expect(isKnownKey(section.labelKey), section.labelKey).toBe(true);
        if (section.subKey) expect(isKnownKey(section.subKey), section.subKey).toBe(true);
        section.rows.forEach(row => {
          expect(isKnownKey(row.labelKey), row.labelKey).toBe(true);
          if (row.hintKey) expect(isKnownKey(row.hintKey), row.hintKey).toBe(true);
          row.controls.forEach(ctrl => {
            if (ctrl.unitKey) expect(isKnownKey(ctrl.unitKey), ctrl.unitKey).toBe(true);
            (ctrl.options || []).forEach(o => {
              if (o.k !== undefined) expect(isKnownKey(o.k), `${ctrl.key}: ${o.k}`).toBe(true);
              else expect(o.text !== undefined || o.weekday !== undefined, `${ctrl.key} option ${o.v} has no label`).toBe(true);
            });
          });
        });
      });
    });

    it('never shows a raw key anywhere in the settings modal', () => {
      window.openSettings();
      const rail = document.getElementById('settings-rail');
      window.SETTINGS_SECTIONS.forEach(section => {
        rail.querySelector(`[data-section="${section.id}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const text = document.getElementById('settings-overlay').textContent;
        expect(text.match(/\b[A-Z][A-Z_]+\.[A-Z][A-Z_.]+\b/), section.id).toBeNull();
      });
    });

    it('t() fills placeholders, picks plural forms and returns unknown keys as-is', () => {
      expect(window.t('STATS.TOTAL_SUFFIX', { count: 3 })).toBe('/ 3 total');
      expect(window.t('CHARTS.TASK_COUNT', { count: 1 })).toBe('1 task');
      expect(window.t('CHARTS.TASK_COUNT', { count: 4 })).toBe('4 tasks');
      expect(window.t('STATS.NO_DUE_DATE', { count: 1 })).toBe('1 task has no due date so overdue is unavailable');
      expect(window.t('GOAL.LINE_TIME')).toBe('{{hours}}h target');
      expect(window.t('NOT.A_KEY')).toBe('NOT.A_KEY');
    });

    it('stays in English when the host has no translation API', async () => {
      window.PluginAPI = {};
      expect(await window.loadTranslations()).toBe(false);
      expect(await window.refreshLanguage()).toBe(false);
      expect(document.getElementById('tab-btn-dashboard').textContent).toBe('Dashboard');
      expect(document.documentElement.lang).toBe('en');
    });

    it('renders static text, data and settings in the host language', async () => {
      fakeHost('de');
      expect(await window.refreshLanguage()).toBe(true);
      expect(document.documentElement.lang).toBe('de');
      expect(document.getElementById('tab-btn-dashboard').textContent).toBe('[de] Dashboard');
      expect(document.getElementById('settings-btn').title).toBe('[de] Settings');
      // Weekday names come from Intl, not from translation files.
      expect(document.querySelector('#weekday-select option[value="1"]').textContent).toBe('Montag');

      window.processData(sampleTasks(), sampleProjects, []);
      expect(document.getElementById('stat-tasks-total').innerText).toBe('[de] / 2 total');
      expect(document.getElementById('details-table-body').textContent).toContain('[de] Done');

      window.openSettings();
      expect(document.querySelector('.settings-panel-title').textContent).toBe('[de] General');
    });

    it('translates text that was already on screen when the strings arrive', async () => {
      window.processData(sampleTasks(), sampleProjects, []);
      expect(document.getElementById('stat-tasks-total').innerText).toBe('/ 2 total');
      fakeHost('de');
      await window.refreshLanguage();
      expect(document.getElementById('stat-tasks-total').innerText).toBe('[de] / 2 total');
    });

    it('never translates task, project or tag names, even ones that look like keys', async () => {
      fakeHost('de');
      await window.refreshLanguage();
      const tasks = [{ id: 'k', parentId: null, title: 'TABS.DASHBOARD', isDone: false,
        projectId: 'pk', tagIds: ['tk'], timeSpentOnDay: { [todayStr()]: 3600000 } }];
      window.processData(tasks, [{ id: 'pk', title: 'STATS.TOTAL_TIME' }], [{ id: 'tk', title: 'CHARTS.OTHER' }]);
      const table = document.getElementById('details-table-body').textContent;
      expect(table).toContain('TABS.DASHBOARD');
      expect(table).toContain('STATS.TOTAL_TIME');
      expect(table).not.toContain('[de] Dashboard');
      expect(table).not.toContain('[de] Total Time Tracked');
      expect(window.latestMetrics.tagData['CHARTS.OTHER']).toBe(3600000);
    });

    it('keeps English for keys the host echoes back untranslated', async () => {
      window.PluginAPI = { translate: vi.fn(async (key) => key), getCurrentLanguage: vi.fn(async () => 'fr') };
      expect(await window.refreshLanguage()).toBe(true);
      expect(document.getElementById('tab-btn-dashboard').textContent).toBe('Dashboard');
      expect(window.t('CHARTS.TASK_COUNT', { count: 2 })).toBe('2 tasks');
    });

    it('escapes translated text that contains markup', async () => {
      fakeHost('de', { 'STATUS.DONE': '<img src="x" onerror="window.__i18nPwned = 1">' });
      await window.refreshLanguage();
      window.processData(sampleTasks(), sampleProjects, []);
      const tbody = document.getElementById('details-table-body');
      expect(tbody.querySelector('img')).toBeNull();
      expect(tbody.textContent).toContain('<img src="x"');
      expect(window.__i18nPwned).toBeUndefined();
    });

    it('shows the unassigned buckets translated but keeps them English inside the metrics', async () => {
      fakeHost('de');
      await window.refreshLanguage();
      window.processData(sampleTasks(), sampleProjects, []);
      expect(window.latestMetrics.projectData['Uncategorized']).toBe(1800000);
      expect(document.getElementById('details-table-body').textContent).toContain('[de] Uncategorized');
      expect(document.getElementById('pie-legend-container').textContent).not.toMatch(/(^|[^\]] )Uncategorized/);
    });

    it('uses the plural forms a language needs even when English has fewer', async () => {
      const host = fakeHost('ru', {
        'CHARTS.TASK_COUNT.one': '{{count}} задача',
        'CHARTS.TASK_COUNT.few': '{{count}} задачи',
        'CHARTS.TASK_COUNT.many': '{{count}} задач',
        'CHARTS.TASK_COUNT.other': '{{count}} задачи'
      });
      await window.refreshLanguage();
      expect(host.translate.mock.calls.map(c => c[0])).toContain('CHARTS.TASK_COUNT.few');
      expect(window.t('CHARTS.TASK_COUNT', { count: 21 })).toBe('21 задача');
      expect(window.t('CHARTS.TASK_COUNT', { count: 3 })).toBe('3 задачи');
      expect(window.t('CHARTS.TASK_COUNT', { count: 5 })).toBe('5 задач');
    });

    it("maps Super Productivity's language codes to locales and rejects malformed ones", async () => {
      fakeHost('zh');
      await window.refreshLanguage();
      expect(document.documentElement.lang).toBe('zh-CN');

      window.PluginAPI.state.lang = 'pt-br';
      await window.refreshLanguage();
      expect(document.documentElement.lang).toBe('pt-BR');

      window.PluginAPI.state.lang = '"><script>';
      await window.refreshLanguage();
      expect(document.documentElement.lang).toBe('en');
    });

    it('switches language when Super Productivity fires languageChange', async () => {
      const host = fakeHost('de');
      window.listenForLanguageChange();
      // Take the handler this page registered rather than whatever is stored
      // last: bootstrap timers left over from earlier tests can register their
      // own. Awaiting it directly keeps the test free of timers.
      const [hookName, onLanguageChange] = host.registerHook.mock.calls[host.registerHook.mock.calls.length - 1];
      expect(hookName).toBe('languageChange');
      await window.refreshLanguage();
      expect(document.getElementById('tab-btn-details').textContent).toBe('[de] Detailed List');

      host.state.lang = 'fr';
      await onLanguageChange({ newLanguage: 'fr' });
      expect(document.getElementById('tab-btn-details').textContent).toBe('[fr] Detailed List');
    });

    it('keeps CSV headings and export filenames in English but translates the text summary', async () => {
      fakeHost('de');
      await window.refreshLanguage();
      window.processData(sampleTasks(), sampleProjects, []);

      expect(window.buildTextSummary('dashboard')).toContain('[de] Productivity Summary');

      window.setSetting('summaryFormat', 'csv');
      expect(window.buildTextSummary('details').split('\n')[0]).toBe('Date,Project,Task,Time,Status');

      const view = window.getActiveViewNode();
      expect(view.label).toBe('[de] Dashboard');
      expect(window.buildExportFilename(view.fileLabel, 'png')).toMatch(/^dashboard-dashboard-/);
    });

    // Every shipped translation file, checked against en.json. A missing key is
    // allowed (the host falls back to English) and only warned about; an extra
    // key, a changed placeholder or an undeclared file is a mistake.
    const I18N_DIR = resolve(__dirname, '../sp-dashboard/i18n');
    const manifestTemplate = JSON.parse(readFileSync(resolve(__dirname, '../sp-dashboard/manifest.json.template'), 'utf8'));
    const languageFiles = readdirSync(I18N_DIR).filter(f => f.endsWith('.json') && f !== 'en.json');
    const placeholders = (s) => (String(s).match(/\{\{\s*\w+\s*\}\}/g) || []).map(p => p.replace(/\s/g, '')).sort();
    // The English text a translated key corresponds to: plural categories
    // English lacks (few, many, …) map onto the group's `other`.
    const englishFor = (key) => {
      if (EN[key] !== undefined) return EN[key];
      const base = key.replace(/\.(zero|one|two|few|many|other)$/, '');
      return base !== key && PLURAL_BASES.has(base) ? EN[`${base}.other`] : undefined;
    };

    it('declares exactly the languages that ship a file', () => {
      const declared = manifestTemplate.i18n.languages.slice().sort();
      const shipped = ['en', ...languageFiles.map(f => f.replace(/\.json$/, ''))].sort();
      expect(declared).toEqual(shipped);
    });

    languageFiles.forEach(file => {
      it(`${file}: no unknown keys, matching placeholders, and a form for every plural`, () => {
        const messages = flatten(JSON.parse(readFileSync(resolve(I18N_DIR, file), 'utf8')));
        Object.entries(messages).forEach(([key, value]) => {
          const english = englishFor(key);
          expect(english, `${file} has a key en.json does not: ${key}`).toBeDefined();
          expect(typeof value, `${file} ${key}`).toBe('string');
          expect(value.trim(), `${file} ${key} is empty`).not.toBe('');
          expect(placeholders(value), `${file} ${key} placeholders`).toEqual(placeholders(english));
        });
        PLURAL_BASES.forEach(base => {
          const forms = Object.keys(messages).filter(k => k.startsWith(`${base}.`));
          if (forms.length) expect(forms, `${file} ${base} needs an "other" form`).toContain(`${base}.other`);
        });
        const missing = Object.keys(EN).filter(k => {
          const base = k.replace(/\.(zero|one|two|few|many|other)$/, '');
          return messages[k] === undefined && !(base !== k && messages[`${base}.other`] !== undefined);
        });
        if (missing.length) console.warn(`[i18n] ${file} falls back to English for ${missing.length} keys:`, missing);
      });
    });

    // Languages that must be complete, and a few strings to spot-check them with.
    const FULL_TRANSLATIONS = [
      { code: 'zh', name: 'Simplified Chinese', lang: 'zh-CN', heatmapTab: '热力图', totalSuffix: '/ 共 2 项', summary: '效率摘要' },
      { code: 'es', name: 'Spanish', lang: 'es', heatmapTab: 'Mapa de calor', totalSuffix: '/ 2 en total', summary: 'Resumen de productividad' },
      { code: 'fr', name: 'French', lang: 'fr', heatmapTab: 'Carte de chaleur', totalSuffix: '/ 2 au total', summary: 'Résumé de productivité' }
    ];

    FULL_TRANSLATIONS.forEach(({ code, name, lang, heatmapTab, totalSuffix, summary }) => {
      it(`${code}.json translates every string`, () => {
        const messages = flatten(JSON.parse(readFileSync(resolve(I18N_DIR, `${code}.json`), 'utf8')));
        const missing = Object.keys(EN).filter(k => {
          const base = k.replace(/\.(zero|one|two|few|many|other)$/, '');
          return messages[k] === undefined && !(base !== k && messages[`${base}.other`] !== undefined);
        });
        expect(missing).toEqual([]);
      });

      it(`renders every tab and settings panel in ${name} with no raw keys or placeholders`, async () => {
        const messages = flatten(JSON.parse(readFileSync(resolve(I18N_DIR, `${code}.json`), 'utf8')));
        window.PluginAPI = {
          // Like the host: the app language's text, else English, else the key.
          translate: vi.fn(async (key) => messages[key] !== undefined ? messages[key] : (EN[key] !== undefined ? EN[key] : key)),
          getCurrentLanguage: vi.fn(async () => code),
          registerHook: vi.fn(async () => {}),
          getTasks: () => new Promise(() => {})
        };
        await window.refreshLanguage();
        expect(document.documentElement.lang).toBe(lang);
        window.processData(sampleTasks(), sampleProjects, []);
        expect(document.getElementById('tab-btn-heatmap').textContent).toBe(heatmapTab);
        expect(document.getElementById('stat-tasks-total').innerText).toBe(totalSuffix);

        const leftovers = /\{\{|\b[A-Z][A-Z_]+\.[A-Z][A-Z_.]+\b/;
        ['dashboard', 'details', 'drilldown', 'heatmap'].forEach(tab => {
          window.switchTab(tab);
          expect(document.getElementById(`view-${tab}`).textContent.match(leftovers), tab).toBeNull();
        });
        window.openSettings();
        const rail = document.getElementById('settings-rail');
        window.SETTINGS_SECTIONS.forEach(section => {
          rail.querySelector(`[data-section="${section.id}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true }));
          expect(document.getElementById('settings-overlay').textContent.match(leftovers), section.id).toBeNull();
        });
        expect(window.buildTextSummary('dashboard')).toContain(summary);
      });
    });

    it('translates the heatmap: controls, title, legend, stats and row labels', async () => {
      fakeHost('de');
      await window.refreshLanguage();
      window.processData(sampleTasks(), sampleProjects, []);
      window.switchTab('heatmap');
      window.setHeatmapDim('project');

      const view = document.getElementById('view-heatmap');
      expect(document.querySelector('#hm-dim-toggle [data-dim="total"]').textContent).toBe('[de] Overall');
      expect(document.querySelector('#hm-metric-select option[value="time"]').textContent).toBe('[de] Time tracked');
      expect(document.getElementById('hm-title').textContent).toBe('[de] [de] Time tracked — [de] by project');
      expect(document.getElementById('hm-stats').textContent).toContain('[de] Active days');
      expect(document.getElementById('hm-legend').textContent).toContain('[de] Less');
      // The internal bucket is translated where it is drawn, the real project is not.
      expect(document.getElementById('hm-a11y').textContent).toContain('[de] Uncategorized');
      expect(document.getElementById('hm-a11y').textContent).toContain('Website');
      expect(view.textContent.match(/\b[A-Z][A-Z_]+\.[A-Z][A-Z_.]+\b/)).toBeNull();
      window.setHeatmapDim('total');
    });

    it('names heatmap weekdays and months in the app language', async () => {
      fakeHost('de');
      await window.refreshLanguage();
      window.processData(sampleTasks(), sampleProjects, []);
      window.switchTab('heatmap');
      window.setHeatmapDim('total');
      const axis = [...document.querySelectorAll('#hm-grid svg > text')].map(n => n.textContent);
      expect(axis.some(l => /^(So|Mo|Di|Mi|Do|Fr|Sa)\.?$/.test(l))).toBe(true);
      expect(axis).not.toContain('Mon');
    });

    it('keeps the heatmap CSV header in English and keeps the selected measure on a language change', async () => {
      const host = fakeHost('de');
      await window.refreshLanguage();
      window.setSetting('summaryFormat', 'csv');
      window.processData(sampleTasks(), sampleProjects, []);
      window.switchTab('heatmap');
      window.setHeatmapDim('project');
      expect(window.buildTextSummary('heatmap').split('\n')[0].startsWith('Project,')).toBe(true);

      const metric = document.getElementById('hm-metric-select');
      metric.value = 'completed';
      metric.dispatchEvent(new Event('change'));
      host.state.lang = 'fr';
      await window.refreshLanguage();
      expect(metric.value).toBe('completed');
      expect(metric.selectedOptions[0].textContent).toBe('[fr] Tasks completed');
      window.setSetting('summaryFormat', 'slack');
      window.setHeatmapDim('total');
    });
  });

  // ==========================================================
  // UPDATE NOTICES
  // The version is stamped in by scripts/minify.sh, so source runs with the
  // placeholder and every helper takes the version as an argument.
  // ==========================================================
  describe('Update notices', () => {
    const DAY_MS = 24 * 3600000;
    const reboot = () => {
      document.documentElement.innerHTML = html;
      const script = Array.from(document.querySelectorAll('script'))
        .find(s => !s.src && s.textContent.includes('processData'));
      new Function(script.textContent).call(window);
    };
    const notice = () => document.getElementById('update-notice');

    afterEach(() => { delete window.PluginAPI; });

    it('stays quiet in source, where the version is still the build placeholder', () => {
      expect(window.PLUGIN_VERSION).toBe('{{VERSION}}');
      expect(window.noteRunningVersion(window.PLUGIN_VERSION)).toBeNull();
      expect(window.getSetting('lastSeenVersion')).toBe('');
    });

    it('orders versions by semver precedence, prereleases below their release', () => {
      const ordered = ['1.2.0-rc.1', '1.2.0-rc.2', '1.2.0-rc.10', '1.2.0', '1.2.1', '1.10.0', '2.0.0'];
      for (let i = 0; i < ordered.length - 1; i++) {
        expect(window.compareVersions(ordered[i], ordered[i + 1]), `${ordered[i]} < ${ordered[i + 1]}`).toBe(-1);
        expect(window.compareVersions(ordered[i + 1], ordered[i])).toBe(1);
      }
      expect(window.compareVersions('1.8.0', '1.8.0')).toBe(0);
    });

    describe('Detecting an update', () => {
      it('says nothing on a fresh install, but remembers the version', () => {
        expect(window.noteRunningVersion('1.9.0')).toBeNull();
        expect(window.getSetting('lastSeenVersion')).toBe('1.9.0');
      });

      it('fires once after an update, and not on the next open', () => {
        window.noteRunningVersion('1.8.0');
        expect(window.noteRunningVersion('1.9.0')).toEqual({ kind: 'updated', version: '1.9.0', from: '1.8.0' });
        expect(window.noteRunningVersion('1.9.0')).toBeNull();
      });

      it('does not call a downgrade an update', () => {
        window.noteRunningVersion('1.9.0');
        expect(window.noteRunningVersion('1.8.0')).toBeNull();
        expect(window.getSetting('lastSeenVersion')).toBe('1.8.0');
      });

      it('treats existing settings without a recorded version as an update from before the notice existed', () => {
        localStorage.setItem(window.SETTINGS_KEY, JSON.stringify({ tabLast: 'details' }));
        reboot();
        expect(window.noteRunningVersion('1.9.0')).toEqual({ kind: 'updated', version: '1.9.0', from: '' });
      });

    });

    describe("What's new popup", () => {
      const overlay = () => document.getElementById('whats-new-overlay');
      const isOpen = () => !overlay().classList.contains('hidden');
      const version = () => window.WHATS_NEW_VERSION;

      it('carries the notes for the version package.json is about to ship', () => {
        // Bumping the version without rewriting the notes fails here, rather than
        // greeting everyone with the previous release's notes.
        const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8'));
        expect(window.WHATS_NEW_VERSION).toBe(pkg.version.split('-')[0]);
      });

      it("opens with this release's notes and a link to the full notes", () => {
        expect(window.openWhatsNew(version())).toBe(true);
        expect(isOpen()).toBe(true);
        expect(document.getElementById('whats-new-title').textContent).toBe(`What's new in ${version()}`);
        expect(document.querySelectorAll('#whats-new-notes li').length).toBeGreaterThan(0);
        document.querySelectorAll('#whats-new-notes li').forEach(li => expect(li.textContent).not.toMatch(/^[A-Z_]+\./));
        const link = document.getElementById('whats-new-link');
        expect(link.href).toBe(`https://github.com/ahanel13/sp-dashboard/releases/tag/v${version()}`);
        expect(link.rel).toContain('noopener');
      });

      // An install that skips releases still hears about anything it has to act
      // on (UPGRADE_NOTICES), however many releases it skips.
      describe('after skipping releases', () => {
        const earlier = () => Array.from(document.querySelectorAll('#whats-new-earlier-notes li')).map(li => li.textContent);
        const shown = (id) => !document.getElementById(id).classList.contains('hidden');
        const settingsNotice = /clicks in Settings didn’t stick/;
        afterEach(() => { if (isOpen()) document.getElementById('whats-new-done').click(); });

        it('carries the settings warning to an upgrade from 1.7.0 to 1.10.0', () => {
          ['1.7.0', '1.9.2', '1.10.0'].forEach(from => {
            window.openWhatsNew(version(), from);
            expect(earlier(), from).toHaveLength(1);
            expect(earlier()[0]).toMatch(settingsNotice);
            expect(document.getElementById('whats-new-earlier-title').textContent).toBe(`Also since ${from}`);
            expect(shown('whats-new-earlier-title')).toBe(true);
            document.getElementById('whats-new-done').click();
          });
        });

        it('links every release since the old version when more than one was skipped', () => {
          window.openWhatsNew(version(), '1.7.0');
          const all = document.getElementById('whats-new-all-link');
          expect(shown('whats-new-all-link')).toBe(true);
          expect(all.textContent).toBe('Every release since 1.7.0 on GitHub');
          expect(all.href).toBe('https://github.com/ahanel13/sp-dashboard/releases');
          expect(all.rel).toContain('noopener');
        });

        it('adds nothing for a user who already saw the notice, or was never affected', () => {
          ['1.10.1', '1.6.0'].forEach(from => {
            window.openWhatsNew(version(), from);
            expect(earlier(), from).toEqual([]);
            expect(shown('whats-new-earlier-title'), from).toBe(false);
            document.getElementById('whats-new-done').click();
          });
        });

        it('shows the notice, and every release, when the old version is unknown', () => {
          window.openWhatsNew(version(), '');
          expect(earlier()[0]).toMatch(settingsNotice);
          expect(document.getElementById('whats-new-earlier-title').textContent).toBe('Also from earlier releases');
          expect(document.getElementById('whats-new-all-link').textContent).toBe('Every release on GitHub');
        });

        it('keeps the extras out when opened without an upgrade', () => {
          window.openWhatsNew(version());
          expect(shown('whats-new-earlier-title')).toBe(false);
          expect(shown('whats-new-all-link')).toBe(false);
        });

        it('names a real release and a translated key for every notice', () => {
          const langs = ['en', 'es', 'fr', 'zh'].map(l =>
            JSON.parse(readFileSync(resolve(__dirname, `../sp-dashboard/i18n/${l}.json`), 'utf8')));
          window.UPGRADE_NOTICES.forEach(n => {
            expect(n.since).toMatch(/^\d+\.\d+\.\d+$/);
            const path = n.key.split('.');
            langs.forEach(d => expect(typeof path.reduce((o, k) => o && o[k], d), n.key).toBe('string'));
          });
        });
      });

      it('shows the notes to a prerelease of the same version, and nothing to any other version', () => {
        expect(window.openWhatsNew(`${version()}-rc.1`)).toBe(true);
        document.getElementById('whats-new-done').click();
        expect(window.openWhatsNew('0.0.1')).toBe(false);
        expect(window.openWhatsNew('{{VERSION}}')).toBe(false);
        expect(isOpen()).toBe(false);
      });

      it('offers the update check to someone who has not turned it on', () => {
        window.openWhatsNew(version());
        const box = document.getElementById('whats-new-check');
        expect(box.checked).toBe(false);
        expect(document.getElementById('whats-new-check-label').textContent).toBe('Check GitHub for new releases');
        box.checked = true;
        box.dispatchEvent(new Event('change'));
        expect(window.getSetting('updateCheck')).toBe(true);
        // The question stays as it was asked.
        expect(document.getElementById('whats-new-check-label').textContent).toBe('Check GitHub for new releases');
      });

      it('asks someone already checking whether to keep going', () => {
        window.setSetting('updateCheck', true);
        window.openWhatsNew(version());
        const box = document.getElementById('whats-new-check');
        expect(box.checked).toBe(true);
        expect(document.getElementById('whats-new-check-label').textContent).toBe('Keep checking GitHub for new releases');
        box.checked = false;
        box.dispatchEvent(new Event('change'));
        expect(window.getSetting('updateCheck')).toBe(false);
      });

      it('"Don\'t show" turns the popup off for future updates, and Settings can turn it back on', () => {
        expect(window.getSetting('whatsNewPopup')).toBe(true);
        window.openWhatsNew(version());
        const box = document.getElementById('whats-new-dont-show');
        expect(box.checked).toBe(false);
        box.checked = true;
        box.dispatchEvent(new Event('change'));
        expect(window.getSetting('whatsNewPopup')).toBe(false);
        window.setSetting('whatsNewPopup', true);
        window.openWhatsNew(version());
        expect(document.getElementById('whats-new-dont-show').checked).toBe(false);
      });

      it('closes from Done, the close button, Escape and the backdrop', () => {
        const closers = [
          () => document.getElementById('whats-new-done').click(),
          () => document.getElementById('whats-new-close').click(),
          () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
          () => overlay().dispatchEvent(new MouseEvent('click', { bubbles: true }))
        ];
        closers.forEach(close => {
          window.openWhatsNew(version());
          close();
          expect(isOpen()).toBe(false);
        });
      });

      it('opens by itself on the first run after an update, and only then', async () => {
        // Source never fires (its version is the placeholder), so run a stamped copy.
        const stamped = html.replace("const PLUGIN_VERSION = '{{VERSION}}';", `const PLUGIN_VERSION = '${version()}';`);
        const boot = async () => {
          document.documentElement.innerHTML = stamped;
          const script = Array.from(document.querySelectorAll('script'))
            .find(s => !s.src && s.textContent.includes('processData'));
          window.PluginAPI = { getTasks: () => new Promise(() => {}) };
          new Function(script.textContent).call(window);
          await new Promise(r => setTimeout(r, 700));
        };
        localStorage.setItem(window.SETTINGS_KEY, JSON.stringify({ lastSeenVersion: '1.0.0' }));
        await boot();
        expect(isOpen()).toBe(true);
        await boot();
        expect(isOpen()).toBe(false);
      });
    });

    describe('"Available" notice', () => {
      const fakeHost = (response) => {
        const host = { request: vi.fn(async () => (typeof response === 'function' ? response() : response)) };
        window.PluginAPI = host;
        return host;
      };

      it('is off by default and never touches the network', async () => {
        const host = fakeHost({ tag_name: 'v9.0.0' });
        expect(window.getSetting('updateCheck')).toBe(false);
        expect(await window.checkForUpdate('1.8.0', Date.now())).toBe(false);
        expect(host.request).not.toHaveBeenCalled();
      });

      it('asks the one declared endpoint, at most once a day', async () => {
        const host = fakeHost({ tag_name: 'v1.9.0' });
        window.setSetting('updateCheck', true);
        const now = Date.now();
        expect(await window.checkForUpdate('1.8.0', now)).toBe(true);
        expect(host.request).toHaveBeenCalledTimes(1);
        expect(host.request.mock.calls[0][0]).toBe(window.RELEASES_API);
        expect(window.getSetting('updateLatest')).toBe('1.9.0');

        expect(await window.checkForUpdate('1.8.0', now + DAY_MS - 1)).toBe(false);
        expect(host.request).toHaveBeenCalledTimes(1);
        expect(await window.checkForUpdate('1.8.0', now + DAY_MS)).toBe(true);
        expect(host.request).toHaveBeenCalledTimes(2);
      });

      it('counts a failed check as the day\'s attempt rather than retrying on every open', async () => {
        const host = fakeHost(() => { throw new Error('offline'); });
        window.setSetting('updateCheck', true);
        const now = Date.now();
        expect(await window.checkForUpdate('1.8.0', now)).toBe(false);
        expect(await window.checkForUpdate('1.8.0', now + 1000)).toBe(false);
        expect(host.request).toHaveBeenCalledTimes(1);
      });

      it('keeps nothing from a response whose tag is not a version', async () => {
        window.setSetting('updateCheck', true);
        for (const tag_name of ['<img src=x onerror=alert(1)>', '1.9', 'v1.9.0/../../evil', 42]) {
          const host = fakeHost({ tag_name });
          window.getAllSettings().updateCheckedAt = 0;
          expect(await window.checkForUpdate('1.8.0', Date.now())).toBe(false);
          expect(host.request).toHaveBeenCalledTimes(1);
          expect(window.getSetting('updateLatest'), String(tag_name)).toBe('');
        }
      });

      it('shows only a newer release, until it is dismissed or the check is turned off', () => {
        window.setSetting('updateCheck', true);
        const settings = window.getAllSettings();
        settings.updateLatest = '1.8.0';
        expect(window.availableUpdate('1.8.0')).toBeNull();
        settings.updateLatest = '1.9.0';
        expect(window.availableUpdate('1.8.0')).toEqual({ kind: 'available', version: '1.9.0', current: '1.8.0' });

        window.renderUpdateNotice(window.availableUpdate('1.8.0'));
        expect(notice().textContent).toContain('Version 1.9.0 is available (you have 1.8.0).');
        notice().querySelector('button').click();
        expect(window.getSetting('updateDismissed')).toBe('1.9.0');
        expect(window.availableUpdate('1.8.0')).toBeNull();

        settings.updateLatest = '1.9.1'; // a later release is news again
        expect(window.availableUpdate('1.8.0')).not.toBeNull();
        window.setSetting('updateCheck', false);
        expect(window.availableUpdate('1.8.0')).toBeNull();
      });
    });

    describe('Bookkeeping', () => {
      it('survives import and reset, which are about preferences, not this install', () => {
        window.noteRunningVersion('1.8.0');
        window.importSettings(JSON.stringify({ lastSeenVersion: '0.0.1', updateDismissed: '9.9.9', updateCheckedAt: 0 }));
        expect(window.getSetting('lastSeenVersion')).toBe('1.8.0');
        expect(window.getSetting('updateDismissed')).toBe('');
        window.resetSettings();
        expect(window.getSetting('lastSeenVersion')).toBe('1.8.0');
      });

      it('repairs a stored version or timestamp that would mislead the check', () => {
        localStorage.setItem(window.SETTINGS_KEY, JSON.stringify({
          lastSeenVersion: '<b>1</b>', updateLatest: 'latest', updateCheckedAt: Date.now() + 365 * DAY_MS
        }));
        reboot();
        expect(window.getSetting('lastSeenVersion')).toBe('');
        expect(window.getSetting('updateLatest')).toBe('');
        expect(window.getSetting('updateCheckedAt')).toBeLessThanOrEqual(Date.now());
      });

      it('declares the update host in the manifest, so the host app can enforce and disclose it', () => {
        const manifest = JSON.parse(readFileSync(resolve(__dirname, '../sp-dashboard/manifest.json.template'), 'utf8'));
        const host = new URL(window.RELEASES_API).hostname;
        expect(manifest.permissions).toContain('http');
        expect(manifest.allowedHosts).toEqual([host]);
        expect(manifest.dataSharing.flatMap(d => d.hosts)).toContain(host);
        expect(manifest.dataSharing.flatMap(d => [...d.data, ...(d.optionalData || [])])).toEqual([]);
      });
    });

    it('keeps the banner and the popup out of every exported view', () => {
      window.renderUpdateNotice({ kind: 'available', version: '9.0.0', current: '1.9.0' });
      window.openWhatsNew(window.WHATS_NEW_VERSION);
      document.querySelectorAll('.view-content').forEach(view => {
        expect(view.contains(notice())).toBe(false);
        expect(view.contains(document.getElementById('whats-new-overlay'))).toBe(false);
      });
    });
  });

  describe('Period range label (issue #19)', () => {
    const label = () => document.getElementById('period-range');
    const pick = (value) => {
      const preset = document.getElementById('date-preset');
      preset.value = value;
      preset.dispatchEvent(new Event('change'));
      window.processData([], []);
    };

    beforeEach(() => {
      vi.useFakeTimers({ now: new Date('2026-11-11T12:00:00').getTime() }); // a Wednesday
      window.setSetting('dateFormat', 'us');
    });
    afterEach(() => vi.useRealTimers());

    it('shows the dates each preset covers, every one of which ends today', () => {
      const expected = {
        today: 'Wed, Nov 11',
        'this-week': 'Nov 9 – 11',
        week: 'Nov 5 – 11',
        month: 'Nov 1 – 11',
        year: 'Dec 1, 2025 – Nov 11, 2026'
      };
      for (const [value, text] of Object.entries(expected)) {
        pick(value);
        expect(label().textContent.replace(/\s+/g, ' ')).toBe(text);
        expect(label().classList.contains('hidden')).toBe(false);
      }
    });

    it('follows the weekday picked for "Starting from weekday"', () => {
      document.getElementById('weekday-select').value = '5'; // Friday
      pick('from-weekday');
      expect(label().textContent.replace(/\s+/g, ' ')).toBe('Nov 6 – 11');
    });

    it('is hidden for a custom range, whose pickers already show the dates', () => {
      pick('week');
      document.getElementById('date-from').value = '2026-10-01';
      document.getElementById('date-to').value = '2026-10-05';
      pick('custom');
      expect(label().classList.contains('hidden')).toBe(true);
      expect(label().textContent).toBe('');
    });

    it('shows the period as picked, not as trimmed by hideNonWorkingDays', () => {
      window.setSetting('hideNonWorkingDays', true);
      pick('month'); // Nov 1 2026 is a Sunday
      expect(window.latestMetrics.weeklyData.labels[0]).toBe('2026-11-02');
      expect(label().textContent.replace(/\s+/g, ' ')).toBe('Nov 1 – 11');
      // Print, export filenames and summaries say the same thing.
      expect(window.getRangeLabel()).toBe(`${window.formatDateShort('2026-11-01')} – ${window.formatDateShort('2026-11-11')}`);
    });

    it('honours the date format setting', () => {
      window.setSetting('dateFormat', 'iso');
      pick('this-week');
      expect(label().textContent).toBe('2026-11-09 – 2026-11-11');
      window.setSetting('dateFormat', 'eu');
      pick('this-week');
      expect(label().textContent.replace(/\s+/g, ' ')).toBe('9–11 Nov');
    });

    it('does not rewrite unchanged text, so a live refresh is not re-announced', () => {
      pick('week');
      const node = label().firstChild;
      window.processData([], []);
      expect(label().firstChild).toBe(node);
    });

    it('describes the Period select, and stays out of every exported view', () => {
      expect(document.getElementById('date-preset').getAttribute('aria-describedby')).toBe('period-range');
      document.querySelectorAll('.view-content').forEach(view => expect(view.contains(label())).toBe(false));
    });
  });

  describe('Host change notifications', () => {
    const pluginSrc = readFileSync(resolve(__dirname, '../sp-dashboard/plugin.js'), 'utf8');
    let api, onAction, frame, posted;

    // plugin.js runs in the host page with PluginAPI as a global.
    const loadPlugin = () => {
      api = {
        Hooks: { ACTION: 'action' },
        registerHook: vi.fn((hook, fn) => { if (hook === 'action') onAction = fn; }),
        getAllTags: vi.fn(async () => [{ id: 't1', title: 'Work' }])
      };
      new Function('PluginAPI', pluginSrc)(api);
    };
    const openDashboard = () => {
      frame = document.createElement('iframe');
      frame.setAttribute('data-plugin-id', 'sp-dashboard');
      document.body.appendChild(frame);
      posted = [];
      frame.contentWindow.postMessage = vi.fn((msg) => posted.push(msg));
    };
    const act = () => onAction({ action: { type: '[TimeTracking] Add time spent' } });

    beforeEach(() => { vi.useFakeTimers(); onAction = null; });
    afterEach(() => { vi.useRealTimers(); delete window.PluginAPI; });

    it('collapses a burst of actions into one message, with the tags', async () => {
      loadPlugin();
      openDashboard();
      for (let i = 0; i < 20; i++) act();
      await vi.advanceTimersByTimeAsync(1499);
      expect(posted).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(posted).toEqual([{ type: 'SP_STATE_CHANGED', tags: [{ id: 't1', title: 'Work' }] }]);
      expect(api.getAllTags).toHaveBeenCalledTimes(1);
    });

    it('still gets through while a timer dispatches every second, at most every 5 s', async () => {
      loadPlugin();
      openDashboard();
      for (let s = 0; s < 12; s++) {
        act();
        await vi.advanceTimersByTimeAsync(1000);
      }
      // A message per action would be 12. The cap lets two through, not none.
      expect(posted.length).toBe(2);
    });

    // The host window outlives the plugin, so a reload must not leave the old
    // download listener answering alongside the new one (catalog review, 1.10.1).
    it('removes its download listener on unload, so a reload saves a PNG once', async () => {
      const unloads = [];
      const clicks = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      URL.createObjectURL = vi.fn(() => 'blob:x');
      URL.revokeObjectURL = vi.fn();
      const load = () => {
        api = {
          Hooks: { ACTION: 'action' },
          registerHook: vi.fn(),
          onUnload: vi.fn((fn) => unloads.push(fn)),
          getAllTags: vi.fn(async () => [])
        };
        new Function('PluginAPI', pluginSrc)(api);
      };
      openDashboard();
      const download = () => window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'SP_DASHBOARD_DOWNLOAD', blob: new Blob(['png']), filename: 'd.png' },
        source: frame.contentWindow
      }));
      // Copies loaded by earlier tests here never unload: exactly the leak, so
      // count what this test's copies add on top of them.
      const clicksFor = () => { const before = clicks.mock.calls.length; download(); return clicks.mock.calls.length - before; };
      try {
        const leftOver = clicksFor();
        load();
        unloads.forEach(fn => fn());   // disabled …
        unloads.length = 0;
        load();                          // … and enabled again
        expect(clicksFor() - leftOver).toBe(1);
        unloads.forEach(fn => fn());
        expect(clicksFor() - leftOver).toBe(0);
      } finally {
        clicks.mockRestore();
      }
    });

    it('still loads on a host without onUnload', () => {
      expect(() => loadPlugin()).not.toThrow();
    });

    it('does nothing while the dashboard is closed', async () => {
      loadPlugin();
      for (let i = 0; i < 5; i++) act();
      await vi.advanceTimersByTimeAsync(10000);
      expect(api.getAllTags).not.toHaveBeenCalled();
    });

    it('does not log to the host console on actions', async () => {
      const log = vi.spyOn(console, 'log');
      loadPlugin();
      openDashboard();
      act();
      await vi.advanceTimersByTimeAsync(2000);
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('runs one reread at a time, folding triggers that arrive mid-read into one more', async () => {
      vi.useRealTimers();
      // Let every earlier test's 500 ms bootstrap fire first, while there is no
      // host, or each would start its own read against the mock below.
      await new Promise(r => setTimeout(r, 600));
      const pending = [];
      window.PluginAPI = {
        getTasks: vi.fn(() => new Promise(res => pending.push(res))),
        getArchivedTasks: vi.fn(async () => []),
        getAllProjects: vi.fn(async () => []),
        getAllTags: vi.fn(async () => [])
      };
      const first = window.pullDataFromSP();
      for (let i = 0; i < 5; i++) window.pullDataFromSP();
      expect(window.PluginAPI.getTasks).toHaveBeenCalledTimes(1);
      pending.shift()([]);
      await vi.waitFor(() => expect(pending.length).toBe(1));
      pending.shift()([]);
      await first;
      expect(window.PluginAPI.getTasks).toHaveBeenCalledTimes(2);
      // Idle again: the next trigger starts a fresh read.
      const next = window.pullDataFromSP();
      expect(window.PluginAPI.getTasks).toHaveBeenCalledTimes(3);
      pending.shift()([]);
      await next;
    });

    it('declares exactly the PluginAPI calls the plugin makes', () => {
      const manifest = JSON.parse(readFileSync(resolve(__dirname, '../sp-dashboard/manifest.json.template'), 'utf8'));
      // Code only: commented-out examples don't count as calls.
      const code = (pluginSrc + '\n' + html).split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
      const used = new Set([...code.matchAll(/PluginAPI\.(\w+)\b/g)].map(m => m[1]));
      // Not data or UI access: wiring, i18n, and the fallback name for getAllTags.
      // `request` is covered by the `http` permission.
      const plumbing = new Set(['Hooks', 'registerHook', 'onUnload', 'translate', 'getCurrentLanguage', 'getTags', 'request']);
      const expected = [...used].filter(m => !plumbing.has(m)).sort();
      expect(manifest.permissions.filter(p => p !== 'http').sort()).toEqual(expected);
    });
  });

  describe('Version label in Settings (#52)', () => {
    const label = () => document.getElementById('settings-version');
    afterEach(() => { delete window.PluginAPI; });

    it('stays hidden while the version is the unstamped placeholder', () => {
      expect(window.PLUGIN_VERSION).toBe('{{VERSION}}');
      document.getElementById('settings-btn').click();
      expect(label().classList.contains('hidden')).toBe(true);
      expect(label().textContent).toBe('');
      expect(label().getAttribute('href')).toBeNull();
    });

    it('shows a stamped version, linked to its release notes, outside every view', async () => {
      const stamped = html.replace("const PLUGIN_VERSION = '{{VERSION}}';", "const PLUGIN_VERSION = '2.3.4';");
      document.documentElement.innerHTML = stamped;
      const script = Array.from(document.querySelectorAll('script'))
        .find(s => !s.src && s.textContent.includes('processData'));
      window.PluginAPI = { getTasks: () => new Promise(() => {}) };
      new Function(script.textContent).call(window);

      document.getElementById('settings-btn').click();
      expect(label().classList.contains('hidden')).toBe(false);
      expect(label().textContent).toBe('Version 2.3.4');
      expect(label().href).toBe('https://github.com/ahanel13/sp-dashboard/releases/tag/v2.3.4');
      expect(label().target).toBe('_blank');
      expect(label().rel).toContain('noopener');
      // Exports copy a view node; the label must not be inside any of them.
      document.querySelectorAll('.view-content').forEach(view => expect(view.contains(label())).toBe(false));
    });
  });

  describe('As built (test exports stripped)', () => {
    it('has no inline event-handler attributes, which the build cannot see', () => {
      // minify.sh renames top-level functions, so an onclick="fn()" in markup
      // names a function that no longer exists in the shipped file.
      const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
      expect(markup.match(/\son[a-z]+\s*=/gi) || []).toEqual([]);
    });

    it('keeps the entity picked in By Project / Tag across a refresh', async () => {
      vi.useFakeTimers();
      try {
        // Run the script the way it ships: without the window.* test exports,
        // so nothing in markup can lean on a global the build removes.
        document.documentElement.innerHTML = html;
        const src = Array.from(document.querySelectorAll('script'))
          .find(sc => !sc.src && sc.textContent.includes('processData')).textContent
          .replace(/\/\* BUILD:TEST-EXPORTS-START[\s\S]*?BUILD:TEST-EXPORTS-END \*\//g, '');
        expect(src).not.toContain('window.setDrillEntity');
        const errors = [];
        const onError = (e) => errors.push(e.error || e.message);
        window.addEventListener('error', onError);
        new Function(src).call(window);
        await vi.advanceTimersByTimeAsync(600); // the file:// mock data loads

        document.getElementById('tab-btn-drilldown').click();
        const select = document.getElementById('drill-entity-select');
        expect(select.options.length).toBeGreaterThan(1);
        const pick = select.options[select.options.length - 1].value;
        expect(select.value).not.toBe(pick);
        select.value = pick;
        select.dispatchEvent(new Event('change'));

        // A refresh rebuilds the list from the current entity.
        document.getElementById('drill-dim-project').click();
        expect(select.value).toBe(pick);
        window.removeEventListener('error', onError);
        expect(errors).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    // Stripping the test exports is not the whole build: terser also rewrites the
    // code, and a compress option can change what it means. booleans_as_integers
    // turned every true/false into 1/0, so no On/Off setting could be changed in
    // the installed plugin while every test against the source passed (#41).
    it('lets every settings button be picked in the real minified build', async () => {
      const root = resolve(__dirname, '..');
      const work = mkdtempSync(join(tmpdir(), 'sp-dashboard-build-'));
      try {
        // minify.sh reads <project>/index.html and ./package.json and writes
        // build/<project>/index.html, all relative to where it runs.
        symlinkSync(join(root, 'sp-dashboard'), join(work, 'sp-dashboard'));
        symlinkSync(join(root, 'package.json'), join(work, 'package.json'));
        mkdirSync(join(work, 'build', 'sp-dashboard'), { recursive: true });
        execFileSync('bash', [join(root, 'scripts', 'minify.sh'), 'sp-dashboard'], { cwd: work, stdio: 'pipe' });
        const built = readFileSync(join(work, 'build', 'sp-dashboard', 'index.html'), 'utf8');

        vi.useFakeTimers();
        localStorage.clear();
        const today = toLocalDate(new Date());
        global.PluginAPI = {
          getTasks: async () => [{ id: 't', title: 'T', projectId: 'p', tagIds: [], subTaskIds: [], timeSpentOnDay: { [today]: 3600000 } }],
          getArchivedTasks: async () => [],
          getAllProjects: async () => [{ id: 'p', title: 'P' }],
          getAllTags: async () => [],
          showSnack: () => {},
          request: async () => ({})
        };
        document.documentElement.innerHTML = built;
        // Names are mangled, so the plugin script is found by size, not by content.
        const src = Array.from(document.querySelectorAll('script'))
          .filter(sc => !sc.src)
          .sort((a, b) => b.textContent.length - a.textContent.length)[0].textContent;
        const errors = [];
        const onError = (e) => errors.push(e.error || e.message);
        window.addEventListener('error', onError);
        try {
          new Function(src).call(window);
          await vi.advanceTimersByTimeAsync(600);
          document.getElementById('settings-btn').click();

          const sections = Array.from(document.querySelectorAll('#settings-rail [data-section]')).map(b => b.dataset.section);
          expect(sections.length).toBeGreaterThan(0);
          let checked = 0;
          for (const section of sections) {
            document.querySelector(`#settings-rail [data-section="${section}"]`).click();
            // One-of-many buttons: On/Off toggles, segmented controls and radios.
            const pickable = () => Array.from(document.querySelectorAll('#settings-panel .set-seg button, #settings-panel .set-opt[data-kind="radio"]'))
              .filter(b => !b.disabled);
            const targets = pickable().filter(b => !b.classList.contains('active')).map(b => [b.dataset.key, b.dataset.value]);
            for (const [key, value] of targets) {
              const btn = pickable().find(b => b.dataset.key === key && b.dataset.value === value);
              if (!btn) continue; // another pick disabled it
              btn.click();
              const now = pickable().find(b => b.dataset.key === key && b.dataset.value === value);
              expect(now && now.classList.contains('active'), `${section} › ${key} = ${value}`).toBe(true);
              checked++;
            }
          }
          expect(checked).toBeGreaterThan(10);
          const stored = JSON.parse(localStorage.getItem('sp-dashboard-settings'));
          expect(typeof stored.debugLogging).toBe('boolean');
          // The build stamps the real version, so the footer label shows it (#52).
          const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
          expect(document.getElementById('settings-version').textContent).toBe(`Version ${version}`);
          expect(errors).toEqual([]);
        } finally {
          window.removeEventListener('error', onError);
          vi.useRealTimers();
        }
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    }, 30000);
  });
});
