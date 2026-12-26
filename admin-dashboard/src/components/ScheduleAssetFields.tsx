import type { Bus } from '../Models/Bus';
import type { Driver } from '../Models/Driver';

export function busLabel(bus: Bus) { return bus.fleetNumber + (bus.registrationNumber ? ' · '+bus.registrationNumber : ''); }
export function driverLabel(driver: Driver) { return driver.fullName + (driver.phone ? ' · '+driver.phone : ''); }
export const availableBus = (bus: Bus) => bus.status==='active' && bus.available;
export const availableDriver = (driver: Driver) => driver.status==='active' && driver.available;
export function AssetFields({ buses, drivers, busId, driverId, setBus, setDriver, disabled }: {
  buses: Bus[]; drivers: Driver[]; busId: string; driverId: string;
  setBus: (id:string)=>void; setDriver: (id:string)=>void; disabled?: boolean;
}) {
  return <>
    <label>Bus<select required value={busId} disabled={disabled} onChange={event=>setBus(event.target.value)}>
      <option value="">Select available bus</option>
      {buses.filter(bus=>availableBus(bus)||bus.id===busId).map(bus=><option value={bus.id} key={bus.id} disabled={!availableBus(bus)}>{busLabel(bus)}{!availableBus(bus)?' (unavailable)':''}</option>)}
      {busId&&!buses.some(bus=>bus.id===busId)&&<option value={busId} disabled>Previously assigned bus</option>}
    </select></label>
    <label>Driver<select required value={driverId} disabled={disabled} onChange={event=>setDriver(event.target.value)}>
      <option value="">Select available driver</option>
      {drivers.filter(driver=>availableDriver(driver)||driver.id===driverId).map(driver=><option value={driver.id} key={driver.id} disabled={!availableDriver(driver)}>{driverLabel(driver)}{!availableDriver(driver)?' (unavailable)':''}</option>)}
      {driverId&&!drivers.some(driver=>driver.id===driverId)&&<option value={driverId} disabled>Previously assigned driver</option>}
    </select></label>
  </>;
}
