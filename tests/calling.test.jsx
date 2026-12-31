import React from 'react';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {render,screen,cleanup} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Calling from '../frontend/src/admin/Calling';
import {callingRequest} from '../frontend/src/callingApi';
vi.mock('../frontend/src/auth',()=>({verifyPassword:vi.fn(async password=>{if(password!=='right-password')throw new Error('Password is incorrect.');})}));
vi.mock('../frontend/src/callingApi',()=>({callingApiConfigured:true,callingRequest:vi.fn(),saveBlob:vi.fn()}));
afterEach(()=>{cleanup();vi.restoreAllMocks();});
beforeEach(()=>{vi.clearAllMocks();});
const student=(id,student_name,extra={})=>({id,student_id:'S'+id,student_name,parent_name:'Ravi',phone:'+91987654321'+id,attendance:92,marks:null,call_status:null,last_error:null,...extra});
const asked=path=>callingRequest.mock.calls.some(([p,o])=>p===path&&(!o||!o.method||o.method==='GET'));

test('saved students show without uploading anything; a new upload adds to them',async()=>{
 const user=userEvent.setup();let sent;const onSaved=vi.fn();
 callingRequest.mockImplementation(async(path,options={})=>{
  if(path==='/calling/import'){sent=options.body;return {students_saved:1,rejected:[{row:3,reason:'Invalid parent phone number'}]};}
  if(path.startsWith('/calling/students?'))return sent?[student('1','Asha'),student('2','Kiran')]:[student('1','Asha')];
  if(path.startsWith('/calling/questions'))return [];
  return {ready:false,missing:['SARVAM_API_KEY']};
 });
 render(<Calling section={{id:'s1'}} onSaved={onSaved}/>);
 await screen.findByText('Asha');expect(asked('/calling/students?section_id=s1')).toBe(true);
 const button=screen.getByRole('button',{name:'Upload and save'});expect(button.disabled).toBe(true);
 await user.upload(screen.getByLabelText('Add students from Excel (.xlsx or .xls, up to 2 MB)'),new File(['x'],'parents.xlsx'));
 await user.click(button);
 await screen.findByText('Kiran');
 expect(screen.getByRole('status').textContent).toContain('1 new students added to this section. Not added: row 3 (Invalid parent phone number).');
 expect(sent.get('section_id')).toBe('s1');expect(onSaved).toHaveBeenCalled();
 await user.type(screen.getByLabelText('Search students'),'kiran');expect(screen.queryByText('Asha')).toBeNull();
 expect(screen.getByText('SARVAM_API_KEY')).toBeTruthy();
});
test('a failed upload is reported',async()=>{
 const user=userEvent.setup();
 callingRequest.mockImplementation(async path=>{if(path==='/calling/import')throw new Error('Missing columns: student_id.');return [];});
 render(<Calling section={{id:'s1'}}/>);
 await screen.findByText('No students in this section');
 await user.upload(screen.getByLabelText('Add students from Excel (.xlsx or .xls, up to 2 MB)'),new File(['x'],'bad.xlsx'));
 await user.click(screen.getByRole('button',{name:'Upload and save'}));
 expect((await screen.findByRole('alert')).textContent).toBe('Missing columns: student_id.');
});
test('the Call button asks for confirmation, then places one call',async()=>{
 const user=userEvent.setup();const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValue(true);
 callingRequest.mockImplementation(async path=>path==='/calling/config'?{ready:true,missing:[]}:path.startsWith('/calling/students?')?[student('1','Asha')]:path==='/calling/call'?{}:[]);
 render(<Calling section={{id:'s1'}}/>);
 const button=await screen.findByRole('button',{name:'Call parent of Asha'});
 await vi.waitFor(()=>expect(button.disabled).toBe(false));
 await user.click(button);expect(callingRequest.mock.calls.some(([path])=>path==='/calling/call')).toBe(false);
 await user.click(button);
 await screen.findByText(/Calling Ravi/);
 expect(confirm).toHaveBeenCalledTimes(2);
 expect(callingRequest.mock.calls.find(([path])=>path==='/calling/call')[1].body).toEqual({student_id:'1'});
});
test('questions can be added, edited and deleted for the section',async()=>{
 const user=userEvent.setup();vi.spyOn(window,'confirm').mockReturnValue(true);
 callingRequest.mockImplementation(async(path,{method,body}={})=>method==='POST'||method==='PUT'?{id:'q1',question_text:body.question_text}:path==='/calling/config'?{ready:true,missing:[]}:[]);
 render(<Calling section={{id:'s1'}}/>);
 await screen.findByText(/No questions saved/);
 await user.type(screen.getByLabelText('New question'),'Is the Wi-Fi good?');await user.click(screen.getByRole('button',{name:'Add question'}));
 await user.click(await screen.findByRole('button',{name:'Options for question: Is the Wi-Fi good?'}));await user.click(screen.getByRole('button',{name:'Edit question: Is the Wi-Fi good?'}));
 await user.clear(screen.getByLabelText('Edit question'));await user.type(screen.getByLabelText('Edit question'),'Is the Wi-Fi fast?');await user.click(screen.getByRole('button',{name:'Save'}));
 await user.click(await screen.findByRole('button',{name:'Options for question: Is the Wi-Fi fast?'}));await user.click(screen.getByRole('button',{name:'Delete question: Is the Wi-Fi fast?'}));
 await user.type(screen.getByLabelText('Enter your login password'),'wrong');await user.click(screen.getByRole('button',{name:'Delete'}));
 await screen.findByText('Password is incorrect.');expect(callingRequest.mock.calls.some(([,o])=>o?.method==='DELETE')).toBe(false);
 await user.type(screen.getByLabelText('Enter your login password'),'right-password');await user.click(screen.getByRole('button',{name:'Delete'}));
 await screen.findByText(/No questions saved/);
 expect(callingRequest.mock.calls.filter(([,o])=>o?.method).map(([p,o])=>[o.method,p])).toEqual([['POST','/calling/questions'],['PUT','/calling/questions/q1'],['DELETE','/calling/questions/q1?section_id=s1']]);
});
test('Call all confirms once and calls every waiting parent number together',async()=>{
 const user=userEvent.setup();const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);
 callingRequest.mockImplementation(async path=>path==='/calling/config'?{ready:true,missing:[]}:path.startsWith('/calling/students?')?[student('1','Asha'),student('2','Kiran'),student('3','Done',{call_status:'completed'})]:path==='/calling/call-all'?{total:2,started:2,failed:[]}:[]);
 render(<Calling section={{id:'s1'}}/>);
 const button=await screen.findByRole('button',{name:'Call all parents (3)'});
 await vi.waitFor(()=>expect(button.disabled).toBe(false));
 await user.click(button);
 await screen.findByText(/Calling 2 of 2 parents/);
 expect(confirm).toHaveBeenCalledTimes(1);
 expect(callingRequest.mock.calls.find(([path])=>path==='/calling/call-all')[1].body).toEqual({section_id:'s1',skip_completed:false});
 await user.click(screen.getByLabelText('Skip parents who already gave feedback'));
 expect(screen.getByRole('button',{name:'Call all parents (2)'})).toBeTruthy();
});
