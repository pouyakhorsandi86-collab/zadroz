const get = id => document.getElementById(id);
const form = get('auth-form');
let register = false;
let next = null;

async function request(path, method = 'GET', body) {
  const response = await fetch('/api/v1/' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

function notice(text) {
  get('message').textContent = text;
}

function report(error) {
  notice({
    400: 'اطلاعات واردشده را بررسی کنید.',
    401: 'نام کاربری یا گذرواژه معتبر نیست، یا باید دوباره وارد شوید.',
    403: 'دسترسی لازم را ندارید.',
    409: 'نام کاربری یا وضعیت سفارش تغییر کرده است. اطلاعات را بازبینی کنید.',
    429: 'لطفاً کمی صبر کنید و دوباره تلاش کنید.',
  }[error.message] || 'ارتباط با سرور برقرار نشد. دوباره تلاش کنید.');
}

async function action(button, handler) {
  button.disabled = true;
  notice('');
  try { await handler(); }
  catch (error) { report(error); }
  finally { button.disabled = false; }
}

function showAccount(account) {
  get('login').hidden = !!account;
  get('account').hidden = !account;
  get('admin').hidden = account?.role !== 'admin';
  get('who').textContent = account ? 'کاربر: ' + account.username : '';
  if (!account) get('orders').replaceChildren();
}

function createOrderRow(order, statuses) {
  const row = document.createElement('article');
  const label = document.createElement('p');
  label.textContent = [order.code, order.type, order.city, order.dateLabel, order.services?.join('، ')].filter(Boolean).join(' · ');
  const field = document.createElement('label');
  field.textContent = 'وضعیت ';
  const select = document.createElement('select');
  for (const [value, name] of Object.entries(statuses)) select.add(new Option(name, value));
  select.value = order.opsStatus || 'new';
  let previous = select.value;
  const save = document.createElement('button');
  save.textContent = 'ذخیرهٔ وضعیت';
  save.onclick = () => action(save, async () => {
    const { status } = await request('admin/orders', 'PATCH', { code: order.code, previous, status: select.value });
    previous = status;
    notice('وضعیت سفارش ذخیره شد.');
  });
  field.append(select);
  row.append(label, field, save);
  return row;
}

async function loadOrders(append = false) {
  const { orders, statuses, next: cursor } = await request('admin/orders' + (append ? '?before=' + next : ''));
  const container = get('orders');
  if (!append) container.replaceChildren();
  if (!append && orders.length === 0) container.textContent = 'سفارشی وجود ندارد.';
  container.append(...orders.map(order => createOrderRow(order, statuses)));
  next = cursor;
  get('more').hidden = !next;
}

get('auth-mode').onclick = () => {
  register = !register;
  get('auth-submit').textContent = get('form-title').textContent = register ? 'ساخت حساب' : 'ورود';
  get('auth-mode').textContent = register ? 'بازگشت به ورود' : 'ساخت حساب';
  get('signup-help').hidden = !register;
  form.elements.password.autocomplete = register ? 'new-password' : 'current-password';
  notice('');
};

form.onsubmit = event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  action(get('auth-submit'), async () => {
    const { account } = await request(register ? 'register' : 'login', 'POST', data);
    form.reset();
    showAccount(account);
    if (account.role === 'admin') await loadOrders();
    else location.assign('/?view=events');
  });
};

get('logout').onclick = () => action(get('logout'), async () => {
  await request('logout', 'POST', {});
  location.replace('/account');
});
get('refresh').onclick = () => action(get('refresh'), () => loadOrders());
get('more').onclick = () => action(get('more'), () => loadOrders(true));
request('account').then(({ account }) => {
  showAccount(account);
  if (account?.role === 'admin') return loadOrders();
}).catch(report);
