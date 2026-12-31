import React from 'react';
import {AdmissionModule} from '../admission';
import {supabase} from '../auth';

// Same address rule as the feedback calling API (see callingApi.js).
const configured=(import.meta.env.VITE_API_URL||'').trim();
const apiUrl=import.meta.env.DEV||/\/\/(localhost|127\.0\.0\.1)/.test(configured)?'':configured.replace(/\/$/,'');
const getAccessToken=async()=>(await supabase.auth.getSession()).data.session?.access_token;

export default function Admissions(){return <AdmissionModule apiUrl={apiUrl} getAccessToken={getAccessToken}/>;}
