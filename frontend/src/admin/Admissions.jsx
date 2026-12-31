import React from 'react';
import {AdmissionModule} from '../admission';
import {supabase} from '../auth';

// Same address rule as the feedback calling API (see callingApi.js).
const apiUrl=import.meta.env.DEV?'':(import.meta.env.VITE_API_URL||'').trim().replace(/\/$/,'');
const getAccessToken=async()=>(await supabase.auth.getSession()).data.session?.access_token;

export default function Admissions(){return <AdmissionModule apiUrl={apiUrl} getAccessToken={getAccessToken}/>;}
