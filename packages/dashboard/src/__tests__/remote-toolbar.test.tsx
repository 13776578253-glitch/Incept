// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {afterEach,expect,it,vi} from 'vitest';
import zh from '../messages/zh.json';
import {emptyDashboard} from '../domain';
import {DashboardToolbar} from '../react/components/dashboard-toolbar';
import {DiagnosticsDrawer} from '../react/sections/workbench/diagnostics-drawer';

afterEach(cleanup);
it('shows the verified remote phase, backlog, refresh delta and all synchronization timestamps',()=>{
  render(<NextIntlClientProvider locale="zh" messages={{dashboard:zh}}><DashboardToolbar
    rangePreset="7d" setRangePreset={()=>{}} setSelectedTrendIndex={()=>{}} data={emptyDashboard('7d')}
    isRefreshing refreshError={false} onRefresh={()=>{}} refreshCycle={1} isPollingPaused={false}
    remoteInfo={{remoteEnabled:true,readMode:'v2',intervalMs:300000,devices:[{id:'device',name:'Windows',online:true,activity:'uploading',
      lastCollectedAt:'2026-10-17T10:00:00Z',lastCommittedAt:'2026-10-17T10:01:00Z',
      lastJob:{status:'completed_no_change',phase:'no_change',dataRevision:5,reviewTotal:40,reviewNew:0,newTokens:18371}}]}}
    remoteDevice="device" setRemoteDevice={()=>{}} remoteState="uploading" refreshInterval={300000}
    lastPageUpdatedAt="2026-10-17T10:02:00Z"/></NextIntlClientProvider>);
  expect(document.querySelector('[role="status"][data-remote-phase="uploading"]')).not.toBeNull();
  expect(screen.getByTestId('sync-timeline').textContent).toContain('采集 ');
  expect(screen.getByTestId('sync-timeline').textContent).toContain('提交 ');
  expect(screen.getByTestId('sync-timeline').textContent).not.toContain('Dashboard');
  expect(screen.getByTestId('sync-timeline').textContent).toContain('刷新 正在上传');
  expect(screen.getByTestId('sync-timeline').textContent).toContain('待审阅 40');
  expect(screen.getByText('+18.4K Tokens').getAttribute('title')).toBe('+18371 Tokens');
  expect(screen.getByRole('button',{name:'正在上传'})).toBeDefined();
});

it('keeps both retry controls compact and sends each failure to its own handler', () => {
  const refresh = vi.fn(), refreshCharts = vi.fn(), trigger = vi.fn();
  const data = emptyDashboard('7d');
  render(<NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}><DashboardToolbar
    rangePreset="7d" setRangePreset={() => {}} setSelectedTrendIndex={() => {}} data={data}
    isRefreshing={false} refreshError onRefresh={refresh} onRefreshCharts={refreshCharts} onTriggerRemoteSync={trigger}
    onOpenDiagnostics={() => {}} refreshCycle={1} isPollingPaused={false} remoteAvailable remoteState="failed"
  /></NextIntlClientProvider>);
  expect(screen.getByRole('progressbar', { name: zh.page.autoRefresh })).toBeDefined();
  expect(screen.queryByText(/s\/refresh/)).toBeNull();
  const chartRetry = screen.getByRole('button', { name: zh.page.retryCharts });
  const uploadRetry = screen.getByRole('button', { name: zh.page.retryUpload });
  const diagnostics = screen.getByRole('button', { name: zh.workbench.diagnosticsOpen });
  for (const button of [chartRetry, uploadRetry, diagnostics]) expect(button.textContent).toBe('');
  fireEvent.click(chartRetry);
  expect(refreshCharts).toHaveBeenCalledTimes(1);
  expect(trigger).not.toHaveBeenCalled();
  fireEvent.click(uploadRetry);
  expect(trigger).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
});
it('shows completed_no_change with a separate historical review count',()=>{
  render(<NextIntlClientProvider locale="zh" messages={{dashboard:zh}}><DashboardToolbar
    rangePreset="7d" setRangePreset={()=>{}} setSelectedTrendIndex={()=>{}} data={emptyDashboard('7d')}
    isRefreshing refreshError={false} onRefresh={()=>{}} refreshCycle={1} isPollingPaused={false}
    remoteInfo={{remoteEnabled:true,readMode:'v2',intervalMs:300000,devices:[{id:'device',name:'Windows',online:true,
      lastCollectedAt:'2026-10-18T06:37:50Z',lastCommittedAt:'2026-10-18T00:55:16Z',
      lastJob:{status:'completed_no_change',phase:'no_change',dataRevision:5,reviewTotal:40,reviewNew:0,newTokens:0}}]}}
    remoteDevice="device" setRemoteDevice={()=>{}} remoteState="no_change" refreshInterval={300000}/>
  </NextIntlClientProvider>);
  expect(screen.getByTestId('sync-timeline').textContent).toContain('刷新 数据无变化');
  expect(screen.getByTestId('sync-timeline').textContent).toContain('待审阅 40');
});
it('hides the registered device name while a single device is bound',()=>{
  render(<NextIntlClientProvider locale="zh" messages={{dashboard:zh}}><DashboardToolbar
    rangePreset="7d" setRangePreset={()=>{}} setSelectedTrendIndex={()=>{}} data={emptyDashboard('7d')}
    isRefreshing={false} refreshError={false} onRefresh={()=>{}} refreshCycle={1} isPollingPaused={false}
    remoteInfo={{remoteEnabled:true,readMode:'v2',intervalMs:300000,devices:[{id:'only',name:'Phase 5 canary Windows',online:true}]}}
    remoteDevice="only" setRemoteDevice={()=>{}} remoteState="idle" refreshInterval={300000}/>
  </NextIntlClientProvider>);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(document.body.textContent).toContain('同步设备 · 设备在线');
  expect(document.body.textContent).not.toContain('Phase 5');
});
it('keeps toolbar compact with nameless popover device switcher and anchors update popover to ring button',()=>{
  const setRemoteDevice = vi.fn();
  render(<NextIntlClientProvider locale="zh" messages={{dashboard:zh}}><DashboardToolbar
    rangePreset="7d" setRangePreset={()=>{}} setSelectedTrendIndex={()=>{}} data={emptyDashboard('7d')}
    isRefreshing={false} refreshError={false} onRefresh={()=>{}} refreshCycle={1} isPollingPaused={false}
    remoteInfo={{remoteEnabled:true,readMode:'v2',intervalMs:300000,devices:[
      {id:'a',name:'Windows DESKTOP-4SPOU3F',online:true},{id:'b',name:'笔记本',online:false}]}}
    remoteDevice="a" setRemoteDevice={setRemoteDevice} remoteState="idle" refreshInterval={300000}/>
  </NextIntlClientProvider>);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(document.body.textContent).not.toContain('DESKTOP-4SPOU3F');
  expect(document.body.textContent).not.toContain('笔记本');

  const device1 = screen.getByRole('button', { name: '设备 1' });
  const device2 = screen.getByRole('button', { name: '设备 2' });
  expect(device1.getAttribute('aria-pressed')).toBe('true');
  expect(device2.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(device2);
  expect(setRemoteDevice).toHaveBeenCalledWith('b');

  const ringBtn = screen.getByRole('progressbar', { name: zh.page.autoRefresh }).closest('button');
  expect(ringBtn?.parentElement?.className).toContain('relative');

  const css = readFileSync(resolve(process.cwd(), 'src/react/dashboard.css'), 'utf8');
  const popoverRule = css.slice(
    css.indexOf('.dashboard-update-popover {'),
    css.indexOf('.dashboard-refresh-icon-btn {'),
  );
  expect(popoverRule).toContain('left: 50%;');
  expect(popoverRule).toContain('translate(-50%, 0)');
});
it('splits chart refresh from remote capture and shows separate job and chart revisions',()=>{
  const onRefreshCharts=vi.fn(),onTriggerRemoteSync=vi.fn();
  const data={...emptyDashboard('7d'),sync:{readMode:'v2' as const,dataRevision:4578}};
  render(<NextIntlClientProvider locale="zh" messages={{dashboard:zh}}><DashboardToolbar
    rangePreset="7d" setRangePreset={()=>{}} setSelectedTrendIndex={()=>{}} data={data}
    isRefreshing={false} refreshError={false} onRefresh={()=>{}} onRefreshCharts={onRefreshCharts} onTriggerRemoteSync={onTriggerRemoteSync}
    onOpenDiagnostics={()=>{}}
    refreshCycle={1} isPollingPaused={false}
    remoteInfo={{remoteEnabled:true,readMode:'v2',intervalMs:300000,devices:[{id:'a',name:'Win',online:true,
      lastCollectedAt:'2026-11-27T13:20:00Z',lastCommittedAt:'2026-11-27T13:20:29Z',
      lastJob:{id:'job-4575',status:'completed',phase:'committed',dataRevision:4575,newTokens:293922}}]}}
    remoteDevice="a" setRemoteDevice={()=>{}} remoteState="committed" refreshInterval={300000}/>
  </NextIntlClientProvider>);
  const refreshBtn=screen.getByRole('button',{name:'刷新图表'});
  const collectBtn=screen.getByRole('button',{name:'立即采集并上传'});
  const diagBtn=screen.getByRole('button',{name:'诊断清单'});
  expect(Boolean(refreshBtn.compareDocumentPosition(collectBtn)&Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  expect(Boolean(collectBtn.compareDocumentPosition(diagBtn)&Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  fireEvent.click(refreshBtn);
  expect(onRefreshCharts).toHaveBeenCalledTimes(1);
  expect(onTriggerRemoteSync).not.toHaveBeenCalled();
  fireEvent.click(collectBtn);
  expect(onTriggerRemoteSync).toHaveBeenCalledTimes(1);
  const timeline=screen.getByTestId('sync-timeline').textContent ?? '';
  expect(timeline).toContain('rev 4575');
  expect(timeline).toContain('图表版本 rev 4578');
});

it('surfaces pre-commit isolated sessions in both toolbar timeline and diagnostics drawer',()=>{
  const remoteInfo={
    remoteEnabled:true,
    readMode:'v2',
    intervalMs:300000,
    devices:[{
      id:'a',
      name:'Win',
      online:true,
      lastCollectedAt:'2026-11-28T10:00:00Z',
      lastCommittedAt:'2026-11-28T09:50:00Z',
      integrity:{
        version:1 as const,
        collectedAt:'2026-11-28T10:00:00Z',
        reportedAt:'2026-11-28T10:00:05Z',
        outcome:'partial_success',
        lastConfirmedRevision:4633,
        totalIsolatedSessions:116,
        actionableSessions:2,
        totalBlockedRecords:347,
        totalBlockedTokens:88084618,
        earliestAffectedAt:'2026-11-26T08:00:00Z',
        requestUsageGaps:[{source:'commandcode' as const,reason:'SUBAGENT_USAGE_UNSTRUCTURED' as const,records:10,reportedTokens:181374}],
        requestUsageSync:[{source:'codex' as const,observedRecords:2,pendingScopes:1,reviewScopes:0,committedRecords:1}],
        collectorSessionIssues:[{source:'kimiCode' as const,sessionHash:'ff12de346780',reason:'INVALID_USAGE_RECORD'}],
        items:[{
          source:'codex',
          sessionHash:'6a9be12c6ea0',
          models:['gpt-6.2-sol'],
          reason:'ROTATION_UNVERIFIED',
          affectedRecords:426,
          blockedRecords:277,
          blockedTokens:67624768,
          firstAffectedAt:'2026-11-26T08:00:00Z',
          lastAffectedAt:'2026-11-28T09:50:00Z',
          lastConfirmedRevision:4345,
        }],
      },
    }],
  };
  render(<NextIntlClientProvider locale="zh" messages={{dashboard:zh}}>
    <DashboardToolbar
      rangePreset="7d" setRangePreset={()=>{}} setSelectedTrendIndex={()=>{}} data={emptyDashboard('7d')}
      isRefreshing={false} refreshError={false} onRefresh={()=>{}} refreshCycle={1} isPollingPaused={false}
      remoteInfo={remoteInfo} remoteDevice="a" setRemoteDevice={()=>{}} remoteState="idle" refreshInterval={300000}/>
    <DiagnosticsDrawer
      open onClose={()=>{}} data={emptyDashboard('7d')}
      remoteInfo={remoteInfo} remoteDevice="a" remoteState="idle"/>
  </NextIntlClientProvider>);
  expect(screen.getByTestId('sync-timeline-isolation').textContent).toContain('提交前隔离');
  expect(screen.getByTestId('sync-timeline-isolation').textContent).toContain('2 个会话');
  const panel=screen.getByTestId('pre-commit-isolation-panel').textContent ?? '';
  expect(panel).toContain('gpt-6.2-sol');
  expect(panel).toContain('6a9be12c6ea0');
  expect(panel).toContain('ROTATION_UNVERIFIED');
  expect(panel).toContain('rev 4633');
  expect(panel).toContain('rev 4345');
  expect(screen.getByTestId('diagnostics-log-notes').textContent).toContain('已按近似量叠加展示（未入计费账本）');
  expect(screen.getByText(/本轮检测 2 条结构化记录.*累计提交 1 条/)).toBeTruthy();
  expect(screen.getByText('ff12de346780 · INVALID_USAGE_RECORD')).toBeTruthy();
});
