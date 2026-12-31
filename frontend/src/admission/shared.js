import { useCallback, useEffect, useRef, useState } from 'react';

export const LEAD_STATUS = {
  new: 'New', interested: 'Interested', follow_up: 'Follow up', callback: 'Call back', not_interested: 'Not interested',
  wrong_number: 'Wrong number', do_not_call: 'Do not call', unreachable: 'Not reached',
};
export const CALL_STATUS = {
  queued: 'Waiting', dialing: 'Ringing', in_progress: 'Live', completed: 'Completed', no_answer: 'No answer',
  busy: 'Busy', failed: 'Failed', cancelled: 'Cancelled',
};
export const ACTIVE = ['queued', 'dialing', 'in_progress'];

/** Loads now and every `ms`, ignoring answers that arrive after a newer request. */
export function usePoll(load, ms) {
  const [state, setState] = useState({});
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++latest.current;
    try {
      const data = await load();
      if (id === latest.current) setState({ data });
    } catch (e) {
      if (id === latest.current) setState((s) => ({ data: s.data, error: e.message }));
    }
  }, [load]);
  useEffect(() => {
    refresh();
    const t = setInterval(() => { if (!document.hidden) refresh(); }, ms);
    return () => { clearInterval(t); latest.current++; };
  }, [refresh, ms]);
  return { ...state, refresh };
}
