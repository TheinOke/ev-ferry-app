import type { SheetData,CellValue } from 'read-excel-file/browser';
import type { RosterBatchRow } from '../Models/CompanyRoster';

export const MAX_ROSTER_ROWS=200;
export const MAX_ROSTER_FILE_BYTES=5*1024*1024;
export interface WorkbookRow {rowNumber:number;employeeName:CellValue|null;phone:CellValue|null;startsOn:CellValue|null;lastServiceDay:CellValue|null}
export interface WorkbookPreview {row:RosterBatchRow;errors:string[]}
const aliases={
  employeeName:['employee name','name','full name','employee full name'],
  phone:['phone number','phone','mobile number','mobile'],
  startsOn:['start date','starts on','enrollment start date'],
  lastServiceDay:['last service day','end date','last day'],
};
const blank=(cell:CellValue|null|undefined)=>cell===null||cell===undefined||cell==='';
const cellText=(cell:CellValue|null)=>cell===null?'':cell instanceof Date?cell.toISOString().slice(0,10):String(cell).trim();
const headerText=(value:CellValue|null)=>cellText(value).toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');
function headerIndex(headers:SheetData[0],names:string[],required:boolean,label:string){
  const indexes=headers.flatMap((value,index)=>names.includes(headerText(value))?[index]:[]);
  if(indexes.length>1)throw new Error('Multiple '+label+' columns were found.');
  if(required&&!indexes.length)throw new Error('Missing '+label+' column. Use the Excel template headings.');
  return indexes[0]??-1;
}
export function workbookRows(sheet:SheetData):WorkbookRow[]{
  const [headers,...data]=sheet;
  if(!headers)throw new Error('The worksheet is empty. Add column headings and employee rows.');
  const employeeName=headerIndex(headers,aliases.employeeName,true,'Employee name');
  const phone=headerIndex(headers,aliases.phone,true,'Phone number');
  const startsOn=headerIndex(headers,aliases.startsOn,false,'Start date');
  const lastServiceDay=headerIndex(headers,aliases.lastServiceDay,false,'Last service day');
  const rows=data.flatMap((row,index)=>{
    const values={employeeName:row[employeeName]??null,phone:row[phone]??null,startsOn:row[startsOn]??null,lastServiceDay:row[lastServiceDay]??null};
    return Object.values(values).every(blank)?[]:[{rowNumber:index+2,...values}];
  });
  if(!rows.length)throw new Error('The worksheet contains no employee rows.');
  if(rows.length>MAX_ROSTER_ROWS)throw new Error('Import up to '+MAX_ROSTER_ROWS+' employees per workbook. Split this file into smaller batches.');
  return rows;
}
export async function readRosterWorkbook(file:File){
  if(!file.name.toLowerCase().endsWith('.xlsx'))throw new Error('Choose an Excel .xlsx workbook.');
  if(file.size>MAX_ROSTER_FILE_BYTES)throw new Error('The workbook must be 5 MB or smaller.');
  const {readSheet}=await import('read-excel-file/browser');
  let sheet:SheetData;
  try{sheet=await readSheet(file,1,{worker:false});}
  catch{throw new Error('Unable to read this workbook. Check that it is a valid, unprotected .xlsx file.');}
  return workbookRows(sheet);
}
function phoneNumber(cell:CellValue|null){
  if(typeof cell==='number'&&!Number.isSafeInteger(cell))return '';
  let value=cellText(cell).replace(/[\s()-]/g,'');
  if(/^09\d+$/.test(value))value='+95'+value.slice(1);
  else if(/^95\d+$/.test(value))value='+'+value;
  return /^\+[1-9][0-9]{7,14}$/.test(value)?value:'';
}
function validDate(value:string){
  return /^\d{4}-\d{2}-\d{2}$/.test(value)&&!value.startsWith('0000')&&Number.isFinite(Date.parse(value))
  &&new Date(value).toISOString().slice(0,10)===value;
}
export function previewRosterWorkbook(rows:WorkbookRow[],defaultDate:string,today:string):WorkbookPreview[]{
  const seen=new Set<string>();
  return rows.map(raw=>{
    const errors:string[]=[];
    const employeeName=typeof raw.employeeName==='string'?raw.employeeName.trim():'';
    const phone=phoneNumber(raw.phone);
    const startsOn=blank(raw.startsOn)?defaultDate:cellText(raw.startsOn);
    const lastServiceDay=blank(raw.lastServiceDay)?null:cellText(raw.lastServiceDay);
    if(!employeeName||employeeName.length>1000||employeeName.includes('\0'))errors.push('Enter an employee name.');
    if(!phone)errors.push('Use a valid international number, such as +959123456789.');
    if(!validDate(startsOn)||startsOn<today)errors.push('Start date must be today or later (YYYY-MM-DD).');
    if(lastServiceDay!==null&&(!validDate(lastServiceDay)||lastServiceDay<startsOn))errors.push('Last service day must be on or after start.');
    const key=[phone,startsOn,lastServiceDay].join('|');
    if(!errors.length){
      if(seen.has(key))errors.push('Duplicate employee enrollment in this workbook.');
      else seen.add(key);
    }
    return {row:{rowNumber:raw.rowNumber,employeeName,phone:phone||cellText(raw.phone),startsOn,lastServiceDay},errors};
  });
}
