import { useMemo, useState } from 'react';
import {
  Activity, Archive, ArrowDown, ArrowUp, Bell, Check, ChevronDown, ChevronLeft,
  ChevronRight, CircleHelp, Clock3, Command, FileText, Filter, Inbox, LayoutDashboard,
  LifeBuoy, LogOut, Menu, MessageCircle, MoreHorizontal, Plus, Search, Send,
  Settings2, ShieldCheck, Sparkles, Tag, Users, X,
} from 'lucide-react';

const seedTickets = [
  { id: 'QN-2841', subject: 'Unable to access my team workspace', customer: 'Maya Patel', email: 'maya.patel@northstar.io', initials: 'MP', color: 'coral', preview: 'I get a blank screen when I try to open the team dashboard.', category: 'Account access', priority: 'High', status: 'Open', time: '8 min ago', assignee: 'Alex Morgan' },
  { id: 'QN-2840', subject: 'Invoice for the October subscription', customer: 'Oliver Chen', email: 'oliver@papertrail.co', initials: 'OC', color: 'blue', preview: 'Could you send me a copy of this month’s invoice?', category: 'Billing', priority: 'Normal', status: 'Open', time: '24 min ago', assignee: 'Unassigned' },
  { id: 'QN-2839', subject: 'Calendar sync stopped working', customer: 'Amara Okafor', email: 'amara@fieldwork.app', initials: 'AO', color: 'purple', preview: 'Events are no longer appearing in my connected calendar.', category: 'Integrations', priority: 'Urgent', status: 'Open', time: '51 min ago', assignee: 'Jordan Lee' },
  { id: 'QN-2838', subject: 'How can I invite a new teammate?', customer: 'Leo Martin', email: 'leo@brightpath.org', initials: 'LM', color: 'green', preview: 'I’d like to add two people to our workspace.', category: 'Getting started', priority: 'Low', status: 'Pending', time: '1 hr ago', assignee: 'Alex Morgan' },
  { id: 'QN-2837', subject: 'Export report has missing rows', customer: 'Sofia Reyes', email: 'sofia@atlasworks.com', initials: 'SR', color: 'amber', preview: 'The CSV export seems to leave out the newest records.', category: 'Technical', priority: 'High', status: 'Open', time: '2 hrs ago', assignee: 'Unassigned' },
  { id: 'QN-2836', subject: 'Update the billing contact on our account', customer: 'Theo Brooks', email: 'theo@meridian.studio', initials: 'TB', color: 'pink', preview: 'Please change our billing contact to Priya.', category: 'Billing', priority: 'Normal', status: 'Resolved', time: '3 hrs ago', assignee: 'Jordan Lee' },
  { id: 'QN-2835', subject: 'Mobile app keeps signing me out', customer: 'Nina Park', email: 'nina@wildfern.com', initials: 'NP', color: 'teal', preview: 'I have to sign in again each time I reopen the app.', category: 'Technical', priority: 'Normal', status: 'Pending', time: '4 hrs ago', assignee: 'Alex Morgan' },
];

const initialTickets = () => {
  try { return JSON.parse(localStorage.getItem('queuenest.tickets')) || seedTickets; }
  catch { return seedTickets; }
};

function Logo() { return <div className="brand-mark"><LifeBuoy size={19} strokeWidth={2.4} /><span>Q</span></div>; }

function Avatar({ initials, color = 'blue', small = false }) {
  return <span className={`avatar avatar-${color} ${small ? 'avatar-small' : ''}`}>{initials}</span>;
}

function QueueNest() {
  const [tickets, setTickets] = useState(initialTickets);
  const [activeNav, setActiveNav] = useState('Inbox');
  const [statusFilter, setStatusFilter] = useState('All tickets');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [newOpen, setNewOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ customer: '', email: '', subject: '', category: 'Technical', priority: 'Normal', message: '' });

  const filteredTickets = useMemo(() => tickets.filter((ticket) => {
    const matchesQuery = `${ticket.id} ${ticket.subject} ${ticket.customer} ${ticket.email}`.toLowerCase().includes(query.toLowerCase());
    const matchesStatus = statusFilter === 'All tickets' || ticket.status === statusFilter;
    return matchesQuery && matchesStatus;
  }), [tickets, query, statusFilter]);

  const persist = (next) => { setTickets(next); localStorage.setItem('queuenest.tickets', JSON.stringify(next)); };
  const showNotice = (message) => { setNotice(message); window.setTimeout(() => setNotice(''), 2500); };
  const updateTicket = (id, changes) => {
    const next = tickets.map((ticket) => ticket.id === id ? { ...ticket, ...changes } : ticket);
    persist(next);
    if (selected?.id === id) setSelected({ ...selected, ...changes });
  };

  const createTicket = (event) => {
    event.preventDefault();
    const initials = form.customer.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'CU';
    const ticket = { ...form, id: `QN-${2842 + tickets.length - seedTickets.length}`, customer: form.customer.trim(), initials, color: 'blue', preview: form.message, status: 'Open', time: 'Just now', assignee: 'Unassigned' };
    persist([ticket, ...tickets]);
    setNewOpen(false); setForm({ customer: '', email: '', subject: '', category: 'Technical', priority: 'Normal', message: '' });
    setStatusFilter('All tickets'); setActiveNav('Inbox'); showNotice('Ticket created successfully');
  };

  const counts = {
    open: tickets.filter((ticket) => ticket.status === 'Open').length,
    mine: tickets.filter((ticket) => ticket.assignee === 'Alex Morgan' && ticket.status !== 'Resolved').length,
    pending: tickets.filter((ticket) => ticket.status === 'Pending').length,
    resolved: tickets.filter((ticket) => ticket.status === 'Resolved').length,
  };

  const navigate = (item) => {
    setActiveNav(item);
    setSelected(null);
    setSidebarOpen(false);
    if (item === 'Inbox') setStatusFilter('All tickets');
    else if (item === 'My tickets') { setStatusFilter('All tickets'); setQuery(''); }
    else if (item === 'Pending') setStatusFilter('Pending');
    else if (item === 'Resolved') setStatusFilter('Resolved');
    else if (item === 'Unassigned') { setStatusFilter('All tickets'); setQuery(''); }
    else { setStatusFilter('All tickets'); setQuery(''); showNotice(`${item} view selected`); }
  };

  return <div className="app-shell">
    <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
      <a className="brand" href="#home" onClick={(event) => { event.preventDefault(); navigate('Inbox'); }}><Logo /><span className="brand-name">queue<span>nest</span></span><span className="brand-beta">HELPDESK</span></a>
      <button className="workspace-switch"><span className="workspace-icon">N</span><span className="workspace-copy"><b>Northstar Studio</b><small>Pro workspace</small></span><ChevronDown size={15} /></button>
      <div className="sidebar-scroll">
        <div className="nav-label">WORKSPACE</div>
        <nav className="nav-group" aria-label="Workspace">
          <NavButton icon={LayoutDashboard} label="Overview" active={activeNav === 'Overview'} onClick={() => navigate('Overview')} />
          <NavButton icon={Inbox} label="Inbox" active={activeNav === 'Inbox'} count={counts.open} onClick={() => navigate('Inbox')} />
          <NavButton icon={Users} label="Customers" active={activeNav === 'Customers'} onClick={() => navigate('Customers')} />
          <NavButton icon={FileText} label="Knowledge base" active={activeNav === 'Knowledge base'} onClick={() => navigate('Knowledge base')} />
          <NavButton icon={Activity} label="Reports" active={activeNav === 'Reports'} onClick={() => navigate('Reports')} />
        </nav>
        <div className="nav-label nav-label-spaced">YOUR QUEUES <button aria-label="Add queue" onClick={() => showNotice('Queue settings opened')}><Plus size={15} /></button></div>
        <nav className="nav-group" aria-label="Ticket queues">
          <NavButton icon={Sparkles} label="My tickets" active={activeNav === 'My tickets'} count={counts.mine} onClick={() => navigate('My tickets')} />
          <NavButton icon={Clock3} label="Pending" active={activeNav === 'Pending'} count={counts.pending} onClick={() => navigate('Pending')} />
          <NavButton icon={Check} label="Resolved" active={activeNav === 'Resolved'} count={counts.resolved} onClick={() => navigate('Resolved')} />
          <NavButton icon={Archive} label="Unassigned" active={activeNav === 'Unassigned'} count={tickets.filter((ticket) => ticket.assignee === 'Unassigned').length} onClick={() => navigate('Unassigned')} />
        </nav>
        <div className="nav-label nav-label-spaced">TAGS <button aria-label="Manage tags" onClick={() => showNotice('Tag settings opened')}><Plus size={15} /></button></div>
        <button className="tag-link" onClick={() => showNotice('Showing feature request tickets')}><span className="tag-dot violet" />Feature request</button>
        <button className="tag-link" onClick={() => showNotice('Showing bug report tickets')}><span className="tag-dot orange" />Bug report</button>
      </div>
      <div className="sidebar-bottom"><button className="nav-button" onClick={() => showNotice('Settings are ready to configure')}><Settings2 size={17} /><span>Settings</span></button><div className="profile-card"><Avatar initials="AM" color="violet" small /><span className="profile-info"><b>Alex Morgan</b><small>Support agent</small></span><button aria-label="Sign out" className="icon-button" onClick={() => { localStorage.removeItem('queuenest.session'); showNotice('Demo session signed out'); }}><LogOut size={16} /></button></div></div>
    </aside>
    {sidebarOpen && <button className="mobile-scrim" aria-label="Close menu" onClick={() => setSidebarOpen(false)} />}
    <main className="main-area">
      <header className="topbar"><button className="mobile-menu icon-button" aria-label="Open menu" onClick={() => setSidebarOpen(true)}><Menu size={20} /></button><div className="breadcrumbs"><span>Support</span><ChevronRight size={15} /><b>{activeNav === 'Inbox' ? 'Inbox' : activeNav}</b></div><div className="topbar-actions"><button className="shortcut-search" onClick={() => document.querySelector('.search-input')?.focus()}><Search size={15} /><span>Search anything...</span><kbd><Command size={11} /> K</kbd></button><button className="icon-button notification-button" aria-label="Notifications" onClick={() => showNotice('You’re all caught up')}><Bell size={18} /><i /></button><Avatar initials="AM" color="violet" small /></div></header>
      <section className="content-area">
        <div className="page-heading"><div><div className="eyebrow">MONDAY, OCTOBER 21, 2024</div><h1>{activeNav === 'Inbox' ? 'Good morning, Alex' : activeNav}</h1><p>Here’s what’s happening with your support queue today.</p></div><button className="primary-button" onClick={() => setNewOpen(true)}><Plus size={17} strokeWidth={2.5} />Create ticket</button></div>
        <div className="metrics-grid">
          <Metric label="Open tickets" value={counts.open} trend="12%" trendLabel="vs. last week" icon={Inbox} tone="blue" />
          <Metric label="Awaiting reply" value={counts.pending} trend="8%" trendLabel="vs. last week" icon={Clock3} tone="amber" />
          <Metric label="Resolved today" value={4 + counts.resolved} trend="18%" trendLabel="vs. last week" icon={Check} tone="green" />
          <Metric label="Avg. first response" value="12m" trend="6%" trendLabel="faster this week" icon={Activity} tone="purple" />
        </div>
        <div className="queue-card">
          <div className="queue-heading"><div><h2>All tickets <span>{filteredTickets.length}</span></h2><p>Manage and respond to customer conversations.</p></div><div className="queue-tools"><label className="queue-search"><Search size={16} /><input className="search-input" placeholder="Search tickets" value={query} onChange={(event) => setQuery(event.target.value)} /></label><button className="secondary-button filter-button" onClick={() => setStatusFilter(statusFilter === 'All tickets' ? 'Open' : 'All tickets')}><Filter size={15} />Filter{statusFilter !== 'All tickets' && <span className="filter-active-dot" />}</button><button className="icon-button more-button" aria-label="More ticket options" onClick={() => showNotice('More ticket options')}><MoreHorizontal size={19} /></button></div></div>
          <div className="queue-tabs"><button className={statusFilter === 'All tickets' ? 'queue-tab active' : 'queue-tab'} onClick={() => setStatusFilter('All tickets')}>All tickets <span>{tickets.length}</span></button><button className={statusFilter === 'Open' ? 'queue-tab active' : 'queue-tab'} onClick={() => setStatusFilter('Open')}>Open <span>{counts.open}</span></button><button className={statusFilter === 'Pending' ? 'queue-tab active' : 'queue-tab'} onClick={() => setStatusFilter('Pending')}>Pending <span>{counts.pending}</span></button><button className={statusFilter === 'Resolved' ? 'queue-tab active' : 'queue-tab'} onClick={() => setStatusFilter('Resolved')}>Resolved <span>{counts.resolved}</span></button></div>
          <div className="table-wrap"><table><thead><tr><th className="check-cell"><input aria-label="Select all tickets" type="checkbox" /></th><th>SUBJECT</th><th>REQUESTER</th><th>PRIORITY</th><th>STATUS</th><th>ASSIGNEE</th><th>UPDATED</th><th /></tr></thead><tbody>{filteredTickets.map((ticket) => <tr key={ticket.id} onClick={() => setSelected(ticket)} className={selected?.id === ticket.id ? 'row-selected' : ''}><td className="check-cell" onClick={(event) => event.stopPropagation()}><input aria-label={`Select ${ticket.id}`} type="checkbox" /></td><td><div className="subject-cell"><b>{ticket.subject}</b><small><span>{ticket.id}</span><i>·</i>{ticket.category}</small></div></td><td><div className="requester-cell"><Avatar initials={ticket.initials} color={ticket.color} small /><span>{ticket.customer}</span></div></td><td><Priority value={ticket.priority} /></td><td><Status value={ticket.status} /></td><td><div className="assignee-cell">{ticket.assignee === 'Unassigned' ? <span className="unassigned-avatar">?</span> : <Avatar initials={ticket.assignee === 'Alex Morgan' ? 'AM' : 'JL'} color={ticket.assignee === 'Alex Morgan' ? 'violet' : 'green'} small />}<span>{ticket.assignee}</span></div></td><td className="time-cell">{ticket.time}</td><td><button className="row-more" aria-label={`More options for ${ticket.id}`} onClick={(event) => { event.stopPropagation(); setSelected(ticket); }}><MoreHorizontal size={17} /></button></td></tr>)}</tbody></table>{filteredTickets.length === 0 && <div className="empty-state"><Inbox size={26} /><b>No tickets found</b><span>Try a different search or filter.</span></div>}</div>
          <div className="table-footer"><span>Showing <b>{filteredTickets.length ? 1 : 0}–{filteredTickets.length}</b> of <b>{filteredTickets.length}</b> tickets</span><div><button className="pagination-button" disabled><ChevronLeft size={16} />Previous</button><button className="pagination-button" disabled>Next<ChevronRight size={16} /></button></div></div>
        </div>
        <footer className="page-footer"><span>QueueNest workspace</span><span><CircleHelp size={14} /> Help center <i>·</i> <ShieldCheck size={14} /> System status: all good</span></footer>
      </section>
    </main>
    {selected && <div className="detail-scrim" onClick={() => setSelected(null)}><section className="ticket-detail" onClick={(event) => event.stopPropagation()}><div className="detail-top"><span className="detail-id">{selected.id}</span><div><button className="icon-button" aria-label="More ticket actions" onClick={() => showNotice('Ticket actions opened')}><MoreHorizontal size={19} /></button><button className="icon-button" aria-label="Close ticket" onClick={() => setSelected(null)}><X size={18} /></button></div></div><div className="detail-content"><div className="detail-category"><Tag size={14} />{selected.category}</div><h2>{selected.subject}</h2><div className="detail-requester"><Avatar initials={selected.initials} color={selected.color} /><div><b>{selected.customer}</b><span>{selected.email}</span></div><span className="detail-time">{selected.time}</span></div><div className="conversation"><div className="conversation-label">LATEST MESSAGE</div><p>{selected.preview}</p><span>From {selected.customer} · {selected.time}</span></div><div className="detail-fields"><div><span>Status</span><button className="detail-select" onClick={() => updateTicket(selected.id, { status: selected.status === 'Resolved' ? 'Open' : 'Resolved' })}><Status value={selected.status} /><ChevronDown size={14} /></button></div><div><span>Assignee</span><button className="detail-select" onClick={() => updateTicket(selected.id, { assignee: selected.assignee === 'Alex Morgan' ? 'Unassigned' : 'Alex Morgan' })}><Avatar initials={selected.assignee === 'Alex Morgan' ? 'AM' : '?'} color="violet" small />{selected.assignee}<ChevronDown size={14} /></button></div><div><span>Priority</span><button className="detail-select" onClick={() => updateTicket(selected.id, { priority: selected.priority === 'High' ? 'Normal' : 'High' })}><Priority value={selected.priority} /><ChevronDown size={14} /></button></div></div><div className="reply-box"><textarea placeholder="Write a reply..." /><div><button className="reply-tool" onClick={() => showNotice('Reply tools')}><Sparkles size={15} /> AI assist</button><button className="send-button" onClick={() => { updateTicket(selected.id, { status: 'Pending', time: 'Just now' }); showNotice('Reply sent'); }}><Send size={14} />Send reply</button></div></div></div></section></div>}
    {newOpen && <div className="modal-scrim" onClick={() => setNewOpen(false)}><section className="new-ticket-modal" onClick={(event) => event.stopPropagation()}><div className="modal-heading"><div><span className="modal-kicker">NEW CONVERSATION</span><h2>Create a ticket</h2><p>Add a customer request to your support queue.</p></div><button className="icon-button" aria-label="Close form" onClick={() => setNewOpen(false)}><X size={19} /></button></div><form onSubmit={createTicket}><div className="form-grid"><label>Customer name<input required value={form.customer} onChange={(event) => setForm({ ...form, customer: event.target.value })} placeholder="e.g. Jamie Rivera" /></label><label>Email address<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="jamie@company.com" /></label></div><label>Subject<input required value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} placeholder="What does the customer need help with?" /></label><div className="form-grid"><label>Category<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}><option>Technical</option><option>Billing</option><option>Account access</option><option>Integrations</option><option>Getting started</option></select></label><label>Priority<select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}><option>Low</option><option>Normal</option><option>High</option><option>Urgent</option></select></label></div><label>Message<textarea required rows="4" value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} placeholder="Describe the request..." /></label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setNewOpen(false)}>Cancel</button><button type="submit" className="primary-button"><Plus size={16} />Create ticket</button></div></form></section></div>}
    {notice && <div className="toast" role="status"><Check size={16} />{notice}</div>}
  </div>;
}

function NavButton({ icon: Icon, label, active, count, onClick }) {
  return <button className={`nav-button ${active ? 'nav-active' : ''}`} onClick={onClick}><Icon size={17} strokeWidth={active ? 2.1 : 1.8} /><span>{label}</span>{count !== undefined && <small>{count}</small>}</button>;
}

function Metric({ label, value, trend, trendLabel, icon: Icon, tone }) {
  return <article className="metric-card"><div className={`metric-icon metric-${tone}`}><Icon size={18} /></div><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-trend"><span><ArrowDown size={13} />{trend}</span><span>{trendLabel}</span></div><div className={`metric-spark spark-${tone}`}><svg viewBox="0 0 86 30" preserveAspectRatio="none"><path d="M1 24 C10 22 11 18 19 20 S30 15 37 17 S48 7 57 12 S69 7 76 9 S81 2 85 4" /><path d="M1 29 C10 27 11 23 19 25 S30 20 37 22 S48 12 57 17 S69 12 76 14 S81 7 85 9 L85 30 L1 30Z" className="spark-fill" /></svg></div></article>;
}

function Priority({ value }) { return <span className={`priority priority-${value.toLowerCase()}`}>{value === 'Urgent' ? <ArrowUp size={13} /> : value === 'High' ? <ArrowUp size={13} /> : value === 'Low' ? <ArrowDown size={13} /> : <span className="normal-dash">—</span>}{value}</span>; }
function Status({ value }) { return <span className={`status status-${value.toLowerCase()}`}><i />{value}</span>; }

export default QueueNest;
