import React from 'react';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {render,screen,cleanup} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Calling from '../src/admin/Calling';
import {callingRequest} from '../src/callingApi';
vi.mock('../src/callingApi',()=>({callingApiConfigured:true,callingRequest:vi.fn(),saveBlob:vi.fn()}));
afterEach(()=>{cleanup();vi.restoreAllMocks();});
beforeEach(()=>{vi.clearAllMocks();});
const row=(id,student_name,status='accepted',reason=null)=>({id,student_id:'S'+id,student_name,parent_name:'Ravi',parent_phone:status==='rejected'?null:'+91987654321'+id,phone_as_entered:'12',details:{attendance:'92'},status,reason});
const list={id:'u1',file_name:'parents.xlsx',total_rows:2,created_at:'2026-01-01T00:00:00Z',calling_upload_rows:[row('1','Asha'),row('2','Kiran','rejected','Invalid parent phone number')]};

test('uploading saves the file and shows the students; calling stays disabled until set up',async()=>{
 const user=userEvent.setup();let sent;const onSaved=vi.fn();
 callingRequest.mockImplementation(async(path,options={})=>{
  if(path==='/calling/import'){sent=options.body;return {upload_id:'u1',students_saved:1};}
  if(path.startsWith('/calling/lists?'))return sent?[list]:[];
  if(path==='/calling/config')return {ready:false,missing:['SARVAM_API_KEY']};
  return list;
 });
 render(<Calling section={{id:'s1'}} onSaved={onSaved}/>);
 await screen.findByText('No students uploaded');
 const button=screen.getByRole('button',{name:'Upload and save'});expect(button.disabled).toBe(true);
 await user.upload(screen.getByLabelText('Excel file (.xlsx or .xls, up to 2 MB)'),new File(['x'],'parents.xlsx'));
 await user.click(button);
 await screen.findByText('Asha');
 expect(screen.getByText('File saved. 1 new students added to this section.')).toBeTruthy();
 expect(screen.getByText('Invalid parent phone number')).toBeTruthy();
 expect(sent.get('section_id')).toBe('s1');expect(onSaved).toHaveBeenCalled();
 await user.type(screen.getByLabelText('Search students'),'kiran');expect(screen.queryByText('Asha')).toBeNull();
 expect(screen.getByText('SARVAM_API_KEY')).toBeTruthy();
 expect(screen.queryByText(/question/i)).toBeNull();
});
test('a failed upload is reported',async()=>{
 const user=userEvent.setup();
 callingRequest.mockImplementation(async path=>{if(path==='/calling/import')throw new Error('Missing columns: student_id.');return [];});
 render(<Calling section={{id:'s1'}}/>);
 await screen.findByText('No students uploaded');
 await user.upload(screen.getByLabelText('Excel file (.xlsx or .xls, up to 2 MB)'),new File(['x'],'bad.xlsx'));
 await user.click(screen.getByRole('button',{name:'Upload and save'}));
 expect((await screen.findByRole('alert')).textContent).toBe('Missing columns: student_id.');
});
test('the Call button asks for confirmation, then places one call',async()=>{
 const user=userEvent.setup();const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValue(true);
 const rows={...list,calling_upload_rows:[{...row('1','Asha'),contact_id:'p1',calling_contacts:{call_status:'pending'}}]};
 callingRequest.mockImplementation(async path=>path==='/calling/config'?{ready:true,missing:[]}:path.startsWith('/calling/lists?')?[list]:path==='/calling/call'?{}:rows);
 render(<Calling section={{id:'s1'}}/>);
 const button=await screen.findByRole('button',{name:'Call parent of Asha'});
 await vi.waitFor(()=>expect(button.disabled).toBe(false));
 await user.click(button);expect(callingRequest.mock.calls.some(([path])=>path==='/calling/call')).toBe(false);
 await user.click(button);
 await screen.findByText(/Calling Ravi/);
 expect(confirm).toHaveBeenCalledTimes(2);
 expect(callingRequest.mock.calls.find(([path])=>path==='/calling/call')[1].body).toEqual({contact_id:'p1'});
});
